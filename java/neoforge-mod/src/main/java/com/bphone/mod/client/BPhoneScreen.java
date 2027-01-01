package com.bphone.mod.client;

import com.bphone.mod.BPhoneConfig;
import com.bphone.mod.BPhoneMod;
import com.bphone.sdk.BPhoneClient;
import com.bphone.sdk.BPhoneException;
import com.google.gson.JsonObject;
import net.minecraft.client.gui.GuiGraphics;
import net.minecraft.client.gui.components.Button;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.network.chat.Component;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class BPhoneScreen extends Screen {
    private static final ExecutorService NETWORK = Executors.newSingleThreadExecutor(runnable -> {
        Thread thread = new Thread(runnable, "BPhone-network");
        thread.setDaemon(true);
        return thread;
    });

    private String status = "Checking BPhone backend...";
    private boolean loading = true;

    protected BPhoneScreen(Component title) {
        super(title);
    }

    @Override
    protected void init() {
        int phoneWidth = Math.min(220, width - 24);
        int phoneHeight = Math.min(260, height - 24);
        int phoneLeft = (width - phoneWidth) / 2;
        int phoneTop = (height - phoneHeight) / 2;

        addRenderableWidget(Button.builder(Component.literal("Messages"), button -> status = "BMessages is not installed yet.")
                .bounds(phoneLeft + 20, phoneTop + 80, 80, 20)
                .build());
        addRenderableWidget(Button.builder(Component.literal("Refresh"), button -> checkBackend())
                .bounds(phoneLeft + 120, phoneTop + 80, 80, 20)
                .build());
        addRenderableWidget(Button.builder(Component.literal("Close"), button -> onClose())
                .bounds(phoneLeft + 70, phoneTop + phoneHeight - 28, 80, 20)
                .build());
        checkBackend();
    }

    private void checkBackend() {
        loading = true;
        status = "Checking BPhone backend...";
        NETWORK.submit(() -> {
            try (BPhoneClient client = new BPhoneClient(BPhoneConfig.BACKEND_URL.get())) {
                String token = BPhoneConfig.ACCESS_TOKEN.get();
                if (!token.isBlank()) {
                    client.setAccessToken(token);
                }
                JsonObject response = client.health();
                loading = false;
                status = "Online: " + response.get("service").getAsString();
            } catch (BPhoneException exception) {
                loading = false;
                status = "Backend error " + exception.getStatusCode();
            } catch (Exception exception) {
                loading = false;
                status = "Offline: " + exception.getClass().getSimpleName();
                BPhoneMod.LOGGER.debug("BPhone health check failed", exception);
            }
        });
    }

    @Override
    public void render(GuiGraphics graphics, int mouseX, int mouseY, float partialTick) {
        super.render(graphics, mouseX, mouseY, partialTick);

        int phoneWidth = Math.min(220, width - 24);
        int phoneHeight = Math.min(260, height - 24);
        int phoneLeft = (width - phoneWidth) / 2;
        int phoneTop = (height - phoneHeight) / 2;

        graphics.fill(phoneLeft, phoneTop, phoneLeft + phoneWidth, phoneTop + phoneHeight, 0xF0121212);
        graphics.fill(phoneLeft + 3, phoneTop + 3, phoneLeft + phoneWidth - 3, phoneTop + 58, 0xFF246BFD);
        graphics.drawCenteredString(font, "BPhone", phoneLeft + phoneWidth / 2, phoneTop + 18, 0xFFFFFFFF);
        graphics.drawCenteredString(font, loading ? "Loading..." : status,
                phoneLeft + phoneWidth / 2, phoneTop + 42, 0xFFFFFFFF);
    }

    @Override
    public boolean isPauseScreen() {
        return false;
    }
}
