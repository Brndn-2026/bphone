import { z } from "zod";

export const appPermissionIds = [
  "profile.read",
  "server.info.read",
  "contacts.read",
  "messages.read",
  "messages.send"
] as const;

const appPermissionSchema = z.enum(appPermissionIds);

const legacyManifestSchema = z.object({
  schemaVersion: z.literal(1),
  pages: z.array(z.object({
    title: z.string().trim().min(1).max(80),
    body: z.string().max(4000)
  }).strict()).length(1)
}).strict();

const navigateActionSchema = z.object({
  type: z.literal("navigate"),
  pageId: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(40)
}).strict();

const nativeActionSchema = z.object({
  type: z.enum(["profile", "server-info", "contacts", "messages"])
}).strict();

const textBlockSchema = z.object({
  type: z.literal("text"),
  text: z.string().max(4000)
}).strict();

const buttonBlockSchema = z.object({
  type: z.literal("button"),
  label: z.string().min(1).max(64),
  action: z.discriminatedUnion("type", [navigateActionSchema, nativeActionSchema])
}).strict();

const modernManifestInputSchema = z.object({
  schemaVersion: z.literal(2),
  permissions: z.array(appPermissionSchema).max(appPermissionIds.length),
  pages: z.array(z.object({
    id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(40),
    title: z.string().min(1).max(80),
    blocks: z.array(z.discriminatedUnion("type", [textBlockSchema, buttonBlockSchema]))
      .min(1)
      .max(24)
  }).strict()).min(1).max(12)
}).strict();

const modernManifestSchema = modernManifestInputSchema
  .superRefine((manifest, context) => {
    const pageIds = new Set(manifest.pages.map(page => page.id));
    if (pageIds.size !== manifest.pages.length) {
      context.addIssue({ code: "custom", path: ["pages"], message: "Page IDs must be unique" });
    }

    const requiredPermissions = new Set<typeof appPermissionIds[number]>();
    for (const [pageIndex, page] of manifest.pages.entries()) {
      if (!page.title.trim()) {
        context.addIssue({
          code: "custom",
          path: ["pages", pageIndex, "title"],
          message: "Page title cannot be blank"
        });
      }
      let actionButtons = 0;
      for (const [blockIndex, block] of page.blocks.entries()) {
        if (block.type !== "button") continue;
        if (!block.label.trim()) {
          context.addIssue({
            code: "custom",
            path: ["pages", pageIndex, "blocks", blockIndex, "label"],
            message: "Button label cannot be blank"
          });
        }
        actionButtons++;
        if (actionButtons > 4) {
          context.addIssue({
            code: "custom",
            path: ["pages", pageIndex, "blocks", blockIndex],
            message: "Each app page may contain at most four action buttons"
          });
        }
        if (block.action.type === "navigate") {
          if (!pageIds.has(block.action.pageId)) {
            context.addIssue({
              code: "custom",
              path: ["pages", pageIndex, "blocks", blockIndex, "action", "pageId"],
              message: "Navigation target must be an app page"
            });
          }
          continue;
        }
        if (block.action.type === "profile") requiredPermissions.add("profile.read");
        if (block.action.type === "server-info") requiredPermissions.add("server.info.read");
        if (block.action.type === "contacts") requiredPermissions.add("contacts.read");
        if (block.action.type === "messages") {
          requiredPermissions.add("messages.read");
          requiredPermissions.add("messages.send");
        }
      }
    }

    const requested = new Set(manifest.permissions);
    if (requested.size !== manifest.permissions.length) {
      context.addIssue({ code: "custom", path: ["permissions"], message: "Permissions must be unique" });
    }
    for (const permission of requiredPermissions) {
      if (!requested.has(permission)) {
        context.addIssue({
          code: "custom",
          path: ["permissions"],
          message: `The app uses ${permission} but did not request it`
        });
      }
    }
    for (const permission of requested) {
      if (!requiredPermissions.has(permission)) {
        context.addIssue({
          code: "custom",
          path: ["permissions"],
          message: `The app requests unused permission ${permission}`
        });
      }
    }
  })
  .transform(manifest => ({
    ...manifest,
    pages: manifest.pages.map(page => ({
      ...page,
      title: page.title.trim(),
      blocks: page.blocks.map(block => block.type === "button"
        ? { ...block, label: block.label.trim() }
        : block),
      body: page.blocks
        .flatMap(block => block.type === "text" ? [block.text] : [])
        .join("\n")
    }))
  }));

export const appManifestSchema = z.union([legacyManifestSchema, modernManifestSchema]);
export const generatedAppDraftSchema = z.object({
  slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).min(3).max(48),
  name: z.string().min(2).max(80),
  description: z.string().min(1).max(500),
  version: z.string().regex(/^\d+\.\d+\.\d+$/).max(32),
  manifest: modernManifestInputSchema
}).strict();
export type AppManifest = z.infer<typeof appManifestSchema>;
export type GeneratedAppDraft = z.infer<typeof generatedAppDraftSchema>;
export type AppPermission = typeof appPermissionIds[number];

export const appActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("profile") }).strict(),
  z.object({ action: z.literal("server-info"), serverId: z.string().uuid() }).strict(),
  z.object({ action: z.literal("contacts") }).strict(),
  z.object({ action: z.literal("conversations") }).strict(),
  z.object({ action: z.literal("conversation"), contactAccountId: z.string().uuid() }).strict(),
  z.object({
    action: z.literal("send-message"),
    contactAccountId: z.string().uuid(),
    content: z.string().trim().min(1).max(2000)
  }).strict()
]);

export type AppAction = z.infer<typeof appActionSchema>;

export function permissionsForAction(action: AppAction): AppPermission[] {
  switch (action.action) {
    case "profile":
      return ["profile.read"];
    case "server-info":
      return ["server.info.read"];
    case "contacts":
      return ["contacts.read"];
    case "conversations":
    case "conversation":
      return ["messages.read"];
    case "send-message":
      return ["messages.send"];
  }
}

export function manifestAllowsAction(manifest: AppManifest, action: AppAction["action"]) {
  if (manifest.schemaVersion !== 2) return false;
  const manifestAction = action === "conversations" || action === "conversation" || action === "send-message"
    ? "messages"
    : action;
  return manifest.pages.some(page => page.blocks.some(block =>
    block.type === "button"
    && block.action.type === manifestAction
  ));
}
