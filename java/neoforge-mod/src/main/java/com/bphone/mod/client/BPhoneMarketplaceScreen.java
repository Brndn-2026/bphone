package com.bphone.mod.client;

import com.bphone.mod.BPhoneConfig;
import com.bphone.mod.BPhoneMod;
import com.bphone.sdk.BPhoneClient;
import com.bphone.sdk.BPhoneException;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.GuiGraphics;
import net.minecraft.client.gui.components.Button;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.network.chat.Component;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class BPhoneMarketplaceScreen extends Screen {
    private static final ExecutorService NETWORK = Executors.newSingleThreadExecutor(runnable -> {
        Thread thread = new Thread(runnable, "BPhone-marketplace");
        thread.setDaemon(true);
        return thread;
    });

    private final Screen parent;
    private final List<JsonObject> apps = new ArrayList<>();
    private final Set<String> installedIds = new HashSet<>();
    private String status = "Loading marketplace...";
    private boolean loading = true;

    public BPhoneMarketplaceScreen(Screen parent) {
        super(Component.literal("BPhone App Marketplace"));
        this.parent = parent;
    }

    @Override
    protected void init() {
        rebuildButtons();
        refreshApps();
    }

    void refreshApps() {
        loading = true;
        status = "Loading marketplace...";
        NETWORK.submit(() -> {
            try (BPhoneClient client = new BPhoneClient(BPhoneConfig.BACKEND_URL.get())) {
                String serverId = BPhoneConfig.SERVER_ID.get().trim();
                JsonArray catalog = client.listMarketplaceApps(serverId).getAsJsonArray("apps");
                JsonArray installed = new JsonArray();
                String token = BPhoneConfig.ACCESS_TOKEN.get();
                if (!token.isBlank() && !serverId.isBlank()) {
                    client.setAccessToken(token);
                    installed = client.listInstalledApps(serverId).getAsJsonArray("apps");
                }

                List<JsonObject> loadedApps = new ArrayList<>();
                Set<String> catalogIds = new HashSet<>();
                for (JsonElement element : catalog) {
                    JsonObject app = element.getAsJsonObject();
                    loadedApps.add(app);
                    catalogIds.add(app.get("id").getAsString());
                }
                Set<String> loadedInstalled = new HashSet<>();
                for (JsonElement element : installed) {
                    JsonObject app = element.getAsJsonObject();
                    String appId = app.get("id").getAsString();
                    loadedInstalled.add(appId);
                    if (!catalogIds.contains(appId)) loadedApps.add(app);
                }
                Minecraft.getInstance().execute(() -> {
                    apps.clear();
                    apps.addAll(loadedApps);
                    installedIds.clear();
                    installedIds.addAll(loadedInstalled);
                    status = serverId.isBlank()
                            ? "Set serverId in BPhone config to see server-approved apps."
                            : (apps.isEmpty() ? "No apps published yet." : "");
                    loading = false;
                    rebuildButtons();
                });
            } catch (BPhoneException exception) {
                Minecraft.getInstance().execute(() -> {
                    status = "Marketplace error " + exception.getStatusCode();
                    loading = false;
                    rebuildButtons();
                });
            } catch (Exception exception) {
                Minecraft.getInstance().execute(() -> {
                    status = "Marketplace unavailable.";
                    loading = false;
                    rebuildButtons();
                });
                BPhoneMod.LOGGER.warn("Unable to load BPhone marketplace", exception);
            }
        });
    }

    private void requestInstall(JsonObject app) {
        JsonArray permissions = new JsonArray();
        JsonObject manifest = app.getAsJsonObject("manifest");
        if (manifest != null && manifest.has("permissions")) {
            permissions = manifest.getAsJsonArray("permissions").deepCopy();
        }
        if (permissions.isEmpty()) {
            toggleInstallation(app, permissions);
            return;
        }
        Minecraft.getInstance().setScreen(new BPhonePermissionScreen(
                this,
                app,
                permissions,
                approved -> toggleInstallation(app, approved)
        ));
    }

    private void toggleInstallation(JsonObject app, JsonArray permissions) {
        String token = BPhoneConfig.ACCESS_TOKEN.get();
        if (token.isBlank()) {
            status = "Set an account accessToken in the client config to install apps.";
            return;
        }
        String serverId = BPhoneConfig.SERVER_ID.get().trim();
        if (serverId.isBlank()) {
            status = "Set serverId in BPhone config to install approved apps.";
            return;
        }
        String appId = app.get("id").getAsString();
        boolean installed = installedIds.contains(appId);
        loading = true;
        status = installed ? "Removing app..." : "Installing app...";
        NETWORK.submit(() -> {
            try (BPhoneClient client = new BPhoneClient(BPhoneConfig.BACKEND_URL.get())) {
                client.setAccessToken(token);
                if (installed) {
                    client.uninstallApp(appId);
                } else {
                    client.installApp(appId, serverId, permissions);
                }
                Minecraft.getInstance().execute(this::refreshApps);
            } catch (BPhoneException exception) {
                Minecraft.getInstance().execute(() -> {
                    status = "App action failed: " + exception.getMessage();
                    loading = false;
                    rebuildButtons();
                });
            } catch (Exception exception) {
                Minecraft.getInstance().execute(() -> {
                    status = "App action failed.";
                    loading = false;
                    rebuildButtons();
                });
                BPhoneMod.LOGGER.warn("Unable to change BPhone app installation", exception);
            }
        });
    }

    private void rebuildButtons() {
        clearWidgets();
        int phoneWidth = Math.min(360, width - 24);
        int phoneHeight = Math.min(380, height - 24);
        int phoneLeft = (width - phoneWidth) / 2;
        int phoneTop = (height - phoneHeight) / 2;

        addRenderableWidget(Button.builder(Component.literal("Refresh"), button -> refreshApps())
                .bounds(phoneLeft + 16, phoneTop + 42, 90, 20)
                .build());

        int displayCount = Math.min(apps.size(), 5);
        for (int index = 0; index < displayCount; index++) {
            JsonObject app = apps.get(index);
            int rowY = phoneTop + 78 + index * 52;
            boolean installed = installedIds.contains(app.get("id").getAsString());
            Button action = Button.builder(Component.literal(installed ? "Open" : "Install"),
                            button -> {
                                if (installed) {
                                    Minecraft.getInstance().setScreen(new BPhoneAppScreen(this, app));
                                } else {
                                    requestInstall(app);
                                }
                            })
                    .bounds(phoneLeft + phoneWidth - 94, rowY, 78, 20)
                    .build();
            action.active = !loading;
            addRenderableWidget(action);
        }

        addRenderableWidget(Button.builder(Component.literal("Back"), button -> onClose())
                .bounds(phoneLeft + phoneWidth - 96, phoneTop + phoneHeight - 28, 80, 20)
                .build());
    }

    @Override
    public void render(GuiGraphics graphics, int mouseX, int mouseY, float partialTick) {
        renderBackground(graphics, mouseX, mouseY, partialTick);
        int phoneWidth = Math.min(360, width - 24);
        int phoneHeight = Math.min(380, height - 24);
        int phoneLeft = (width - phoneWidth) / 2;
        int phoneTop = (height - phoneHeight) / 2;

        graphics.fill(phoneLeft, phoneTop, phoneLeft + phoneWidth, phoneTop + phoneHeight, 0xF0121212);
        graphics.fill(phoneLeft + 3, phoneTop + 3, phoneLeft + phoneWidth - 3, phoneTop + 58, 0xFF246BFD);
        graphics.drawCenteredString(font, "BPhone Marketplace",
                phoneLeft + phoneWidth / 2, phoneTop + 16, 0xFFFFFFFF);
        graphics.drawString(font, status, phoneLeft + 16, phoneTop + 68, 0xFFDCE6FF);

        for (int index = 0; index < Math.min(apps.size(), 5); index++) {
            JsonObject app = apps.get(index);
            int rowY = phoneTop + 78 + index * 52;
            graphics.drawString(font, truncate(app.get("name").getAsString(), 30),
                    phoneLeft + 16, rowY, 0xFFFFFFFF);
            graphics.drawString(font, truncate(app.get("description").getAsString(), 40),
                    phoneLeft + 16, rowY + 17, 0xFFB4C0D8);
        }
        if (apps.size() > 5) {
            graphics.drawString(font, "Showing 5 of " + apps.size() + " apps",
                    phoneLeft + 16, phoneTop + phoneHeight - 24, 0xFFB4C0D8);
        }
        super.render(graphics, mouseX, mouseY, partialTick);
    }

    private static String truncate(String text, int maxLength) {
        return text.length() <= maxLength ? text : text.substring(0, maxLength - 3) + "...";
    }

    @Override
    public void onClose() {
        Minecraft.getInstance().setScreen(parent);
    }

    @Override
    public boolean isPauseScreen() {
        return false;
    }
}
