package com.bphone.mod.client;

import com.bphone.mod.BPhoneConfig;
import com.bphone.mod.BPhoneMod;
import com.bphone.sdk.BPhoneClient;
import com.bphone.sdk.BPhoneException;
import com.google.gson.JsonObject;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.GuiGraphics;
import net.minecraft.client.gui.components.Button;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.network.chat.Component;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class BPhoneAppScreen extends Screen {
    private static final ExecutorService NETWORK = Executors.newSingleThreadExecutor(runnable -> {
        Thread thread = new Thread(runnable, "BPhone-app");
        thread.setDaemon(true);
        return thread;
    });

    private final Screen parent;
    private final JsonObject app;
    private String status = "";
    private boolean loading;

    public BPhoneAppScreen(Screen parent, JsonObject app) {
        super(Component.literal(app.get("name").getAsString()));
        this.parent = parent;
        this.app = app;
    }

    @Override
    protected void init() {
        int phoneWidth = Math.min(360, width - 24);
        int phoneHeight = Math.min(360, height - 24);
        int phoneLeft = (width - phoneWidth) / 2;
        int phoneTop = (height - phoneHeight) / 2;

        Button removeButton = Button.builder(Component.literal("Remove app"), button -> uninstall())
                .bounds(phoneLeft + 16, phoneTop + phoneHeight - 32, 110, 20)
                .build();
        removeButton.active = !loading;
        addRenderableWidget(removeButton);
        addRenderableWidget(Button.builder(Component.literal("Back"), button -> onClose())
                .bounds(phoneLeft + phoneWidth - 96, phoneTop + phoneHeight - 32, 80, 20)
                .build());
    }

    private void uninstall() {
        String token = BPhoneConfig.ACCESS_TOKEN.get();
        if (token.isBlank()) {
            status = "Set an account accessToken in the client config to remove apps.";
            return;
        }
        loading = true;
        status = "Removing app...";
        NETWORK.submit(() -> {
            try (BPhoneClient client = new BPhoneClient(BPhoneConfig.BACKEND_URL.get())) {
                client.setAccessToken(token);
                client.uninstallApp(app.get("id").getAsString());
                Minecraft.getInstance().execute(() -> {
                    Minecraft.getInstance().setScreen(parent);
                    if (parent instanceof BPhoneMarketplaceScreen marketplace) {
                        marketplace.refreshApps();
                    }
                });
            } catch (BPhoneException exception) {
                Minecraft.getInstance().execute(() -> {
                    status = "Remove failed: " + exception.getMessage();
                    loading = false;
                });
            } catch (Exception exception) {
                Minecraft.getInstance().execute(() -> {
                    status = "Remove failed.";
                    loading = false;
                });
                BPhoneMod.LOGGER.warn("Unable to remove BPhone app", exception);
            }
        });
    }

    @Override
    public void render(GuiGraphics graphics, int mouseX, int mouseY, float partialTick) {
        renderBackground(graphics, mouseX, mouseY, partialTick);
        int phoneWidth = Math.min(360, width - 24);
        int phoneHeight = Math.min(360, height - 24);
        int phoneLeft = (width - phoneWidth) / 2;
        int phoneTop = (height - phoneHeight) / 2;

        graphics.fill(phoneLeft, phoneTop, phoneLeft + phoneWidth, phoneTop + phoneHeight, 0xF0121212);
        graphics.fill(phoneLeft + 3, phoneTop + 3, phoneLeft + phoneWidth - 3, phoneTop + 58, 0xFF246BFD);
        graphics.drawCenteredString(font, app.get("name").getAsString(),
                phoneLeft + phoneWidth / 2, phoneTop + 16, 0xFFFFFFFF);
        graphics.drawString(font, "v" + app.get("version").getAsString()
                        + " by " + app.get("developer").getAsString(),
                phoneLeft + 16, phoneTop + 70, 0xFFB4C0D8);
        graphics.drawString(font, "Page: " + app.getAsJsonObject("manifest")
                        .getAsJsonArray("pages").get(0).getAsJsonObject().get("title").getAsString(),
                phoneLeft + 16, phoneTop + 92, 0xFFFFFFFF);
        String body = app.getAsJsonObject("manifest").getAsJsonArray("pages")
                .get(0).getAsJsonObject().get("body").getAsString();
        graphics.drawWordWrap(font, Component.literal(body), phoneLeft + 16, phoneTop + 116,
                phoneWidth - 32, 0xFFFFFFFF);
        if (!status.isEmpty()) {
            graphics.drawString(font, status, phoneLeft + 16, phoneTop + phoneHeight - 60, 0xFFFFC4C4);
        }
        super.render(graphics, mouseX, mouseY, partialTick);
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
