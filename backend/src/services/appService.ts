import { randomUUID } from "node:crypto";
import type { DatabaseAdapter } from "../storage";
import { AuditService } from "./auditService";
import { isUniqueConstraintError } from "../storage";
import { AccountService } from "./accountService";
import { MessagingService } from "./messagingService";
import { ServerService } from "./serverService";
import {
  manifestAllowsAction,
  permissionsForAction,
  type AppAction,
  type AppManifest,
  type AppPermission
} from "./appManifest";

export class AppServiceError extends Error {
  constructor(message: string, readonly statusCode: number) {
    super(message);
    this.name = "AppServiceError";
  }
}

interface AppInput {
  slug: string;
  name: string;
  description: string;
  version: string;
  manifest: AppManifest;
}

export class AppService {
  private audit: AuditService;
  private accounts: AccountService;
  private messaging: MessagingService;
  private servers: ServerService;

  constructor(private db: DatabaseAdapter) {
    this.audit = new AuditService(db);
    this.accounts = new AccountService(db);
    this.messaging = new MessagingService(db);
    this.servers = new ServerService(db);
  }

  async listPublished(serverId?: string) {
    if (serverId) await this.requireServerPolicy(serverId, "allow_custom_app_installs");
    const serverFilter = serverId
      ? "(apps.server_id IS NULL OR apps.server_id = ?)"
      : "apps.server_id IS NULL";
    const rows = await this.db.all(`
      SELECT apps.id, apps.slug, apps.name, apps.description, apps.version,
             apps.manifest, apps.published_at, apps.server_id, accounts.username AS developer,
             CAST(COUNT(app_installations.account_id) AS INTEGER) AS install_count
      FROM apps
      JOIN accounts ON accounts.id = apps.developer_account_id
      LEFT JOIN app_installations ON app_installations.app_id = apps.id
      WHERE apps.status = 'published' AND ${serverFilter}
      GROUP BY apps.id, accounts.username
      ORDER BY apps.published_at DESC, LOWER(apps.name)
    `, ...(serverId ? [serverId] : []));
    return rows.map(row => this.deserialize(row));
  }

  async listDeveloperApps(accountId: string) {
    const rows = await this.db.all(`
      SELECT apps.id, apps.slug, apps.name, apps.description, apps.version,
             apps.manifest, apps.status, apps.published_at, apps.server_id,
             accounts.username AS developer,
             CAST(COUNT(app_installations.account_id) AS INTEGER) AS install_count
      FROM apps
      JOIN accounts ON accounts.id = apps.developer_account_id
      LEFT JOIN app_installations ON app_installations.app_id = apps.id
      WHERE apps.developer_account_id = ?
      GROUP BY apps.id, accounts.username
      ORDER BY apps.updated_at DESC, LOWER(apps.name)
    `, accountId);
    return rows.map(row => this.deserialize(row));
  }

  async create(accountId: string, input: AppInput) {
    const appId = randomUUID();
    try {
      await this.db.run(`
        INSERT INTO apps
          (id, developer_account_id, slug, name, description, version, manifest)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `,
        appId,
        accountId,
        input.slug,
        input.name,
        input.description,
        input.version,
        JSON.stringify(input.manifest)
      );
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new AppServiceError("An app with this slug already exists", 409);
      }
      throw error;
    }
    await this.audit.record("app.created", { accountId, metadata: { appId, slug: input.slug } });
    return this.getOwned(accountId, appId);
  }

  async update(accountId: string, appId: string, input: AppInput) {
    let result: { changes: number };
    try {
      result = await this.db.run(`
        UPDATE apps
        SET slug = ?, name = ?, description = ?, version = ?, manifest = ?,
            status = 'draft', server_id = NULL, published_at = NULL, updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND developer_account_id = ?
      `,
        input.slug,
        input.name,
        input.description,
        input.version,
        JSON.stringify(input.manifest),
        appId,
        accountId
      );
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new AppServiceError("An app with this slug already exists", 409);
      }
      throw error;
    }
    if (result.changes === 0) throw new AppServiceError("App not found", 404);
    await this.audit.record("app.updated", { accountId, metadata: { appId, slug: input.slug } });
    return this.getOwned(accountId, appId);
  }

  async publish(accountId: string, appId: string, serverId: string) {
    const owned = await this.db.get(
      "SELECT id FROM apps WHERE id = ? AND developer_account_id = ?",
      appId,
      accountId
    );
    if (!owned) throw new AppServiceError("App not found", 404);
    await this.requireServerPolicy(serverId, "allow_custom_app_publishing");
    const result = await this.db.run(`
      UPDATE apps
      SET server_id = ?, status = 'published',
          published_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND developer_account_id = ?
    `, serverId, appId, accountId);
    if (result.changes === 0) throw new AppServiceError("App not found", 404);
    await this.audit.record("app.published", { accountId, metadata: { appId } });
    return this.getOwned(accountId, appId);
  }

  async install(
    accountId: string,
    appId: string,
    serverId: string,
    permissions: AppPermission[] = []
  ) {
    await this.db.transaction(async () => {
      await this.requireServerPolicy(serverId, "allow_custom_app_installs");
      await this.requireLinkedPlayer(accountId, serverId);
      const app = await this.db.get<{
        id: string;
        server_id: string | null;
        manifest: string;
      }>(`
        SELECT id, server_id, manifest FROM apps WHERE id = ? AND status = 'published'
      `, appId);
      if (!app) throw new AppServiceError("Published app not found", 404);
      if (app.server_id && app.server_id !== serverId) {
        throw new AppServiceError("Published app not found for this server", 404);
      }
      const manifest = JSON.parse(app.manifest) as AppManifest;
      const requestedPermissions = manifest.schemaVersion === 2 ? manifest.permissions : [];
      if (new Set(permissions).size !== permissions.length
          || permissions.some(permission => !requestedPermissions.includes(permission))) {
        throw new AppServiceError("Granted permissions must be requested by the app.", 400);
      }
      const result = await this.db.run(`
        INSERT INTO app_installations (account_id, app_id, permissions)
        VALUES (?, ?, ?)
        ON CONFLICT (account_id, app_id)
        DO UPDATE SET permissions = excluded.permissions
      `, accountId, appId, JSON.stringify(permissions));
      if (result.changes > 0) {
        await this.audit.record("app.installed", { accountId, metadata: { appId } });
      }
    });
    return { installed: true, appId, grantedPermissions: permissions };
  }

  async uninstall(accountId: string, appId: string) {
    const result = await this.db.run(`
      DELETE FROM app_installations WHERE account_id = ? AND app_id = ?
    `, accountId, appId);
    if (result.changes > 0) {
      await this.audit.record("app.uninstalled", { accountId, metadata: { appId } });
    }
    return { removed: result.changes > 0, appId };
  }

  async listInstalled(accountId: string, serverId: string) {
    await this.requireServerPolicy(serverId, "allow_custom_app_installs");
    await this.requireLinkedPlayer(accountId, serverId);
    const rows = await this.db.all(`
      SELECT apps.id, apps.slug, apps.name, apps.description, apps.version,
             apps.manifest, apps.published_at, accounts.username AS developer,
             app_installations.installed_at, app_installations.permissions
      FROM app_installations
      JOIN apps ON apps.id = app_installations.app_id
      JOIN accounts ON accounts.id = apps.developer_account_id
      WHERE app_installations.account_id = ?
        AND (apps.server_id IS NULL OR apps.server_id = ?)
      ORDER BY app_installations.installed_at DESC
    `, accountId, serverId);
    return rows.map(row => this.deserialize(row));
  }

  async runAction(accountId: string, appId: string, action: AppAction) {
    const installedApp = await this.db.get<{
      manifest: string;
      server_id: string | null;
      permissions: string;
    }>(`
      SELECT apps.manifest, apps.server_id, app_installations.permissions
      FROM apps
      JOIN app_installations ON app_installations.app_id = apps.id
      WHERE apps.id = ? AND apps.status = 'published' AND app_installations.account_id = ?
    `, appId, accountId);
    if (!installedApp) throw new AppServiceError("Installed app not found", 404);

    const manifest = JSON.parse(installedApp.manifest) as AppManifest;
    if (!manifestAllowsAction(manifest, action.action)) {
      throw new AppServiceError("This action is not declared by the app.", 403);
    }

    const grants = JSON.parse(installedApp.permissions) as AppPermission[];
    const missingPermission = permissionsForAction(action).find(permission => !grants.includes(permission));
    if (missingPermission) {
      throw new AppServiceError(`The app was not granted ${missingPermission}.`, 403);
    }

    switch (action.action) {
      case "profile": {
        const account = await this.accounts.getAccount(accountId);
        if (!account) throw new AppServiceError("BPhone account not found", 404);
        return { account };
      }
      case "server-info": {
        if (installedApp.server_id && installedApp.server_id !== action.serverId) {
          throw new AppServiceError("App is not published for this server.", 403);
        }
        await this.requireServerPolicy(action.serverId, "allow_custom_app_installs");
        await this.requireLinkedPlayer(accountId, action.serverId);
        const server = await this.servers.getPublicInfo(action.serverId);
        if (!server) throw new AppServiceError("Active server not found", 404);
        return { server };
      }
      case "contacts": {
        const contacts = await this.messaging.listContacts(accountId);
        return { contacts: contacts.filter(contact => contact.status === "accepted") };
      }
      case "conversations":
        return { conversations: await this.messaging.listConversations(accountId) };
      case "conversation":
        return {
          messages: await this.messaging.getConversation(accountId, action.contactAccountId)
        };
      case "send-message":
        try {
          return {
            message: await this.messaging.sendMessage(accountId, action.contactAccountId, action.content)
          };
        } catch (error) {
          if (error instanceof Error && (
            error.message === "You cannot message yourself"
            || error.message === "You can only message accepted contacts"
          )) {
            throw new AppServiceError(error.message, 403);
          }
          throw error;
        }
    }
  }

  private async getOwned(accountId: string, appId: string) {
    const app = await this.db.get(`
      SELECT apps.id, apps.slug, apps.name, apps.description, apps.version,
             apps.manifest, apps.status, apps.published_at, accounts.username AS developer,
             apps.server_id,
             (SELECT CAST(COUNT(*) AS INTEGER) FROM app_installations WHERE app_id = apps.id) AS install_count
      FROM apps
      JOIN accounts ON accounts.id = apps.developer_account_id
      WHERE apps.id = ? AND apps.developer_account_id = ?
    `, appId, accountId);
    if (!app) throw new AppServiceError("App not found", 404);
    return this.deserialize(app);
  }

  private deserialize(row: unknown) {
    const app = row as Record<string, unknown> & { manifest: string; permissions?: string };
    return {
      ...app,
      manifest: JSON.parse(app.manifest),
      ...(app.permissions === undefined ? {} : { permissions: JSON.parse(app.permissions) })
    };
  }

  private async requireServerPolicy(serverId: string, policy: "allow_custom_app_installs" | "allow_custom_app_publishing") {
    const server = await this.db.get<{ enabled: boolean | number }>(`
      SELECT ${policy} AS enabled FROM servers
      WHERE id = ? AND status = 'active'
    `, serverId);
    if (!server?.enabled) {
      const message = policy === "allow_custom_app_installs"
        ? "Custom app installs are disabled on this server."
        : "This server has not enabled custom app publishing.";
      throw new AppServiceError(message, 403);
    }
  }

  private async requireLinkedPlayer(accountId: string, serverId: string) {
    const identity = await this.db.get(`
      SELECT 1 FROM minecraft_identity_links
      WHERE account_id = ? AND server_id = ?
      LIMIT 1
    `, accountId, serverId);
    if (!identity) {
      throw new AppServiceError("Link your Minecraft identity on this server before installing apps.", 403);
    }
  }
}
