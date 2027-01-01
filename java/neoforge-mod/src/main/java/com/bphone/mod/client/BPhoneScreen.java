package com.bphone.mod.client;

import com.bphone.mod.BPhoneConfig;
import com.bphone.mod.BPhoneMod;
import com.bphone.sdk.BPhoneClient;
import com.bphone.sdk.BPhoneException;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.GuiGraphics;
import net.minecraft.client.gui.components.Button;
import net.minecraft.client.gui.components.EditBox;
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
    private EditBox identityChallenge;

    protected BPhoneScreen(Component title) {
        super(title);
    }

    @Override
    protected void init() {
        int phoneWidth = Math.min(240, width - 24);
        int phoneHeight = Math.min(250, height - 24);
        int phoneLeft = (width - phoneWidth) / 2;
        int phoneTop = (height - phoneHeight) / 2;

        identityChallenge = new EditBox(font, phoneLeft + 16, phoneTop + 82, phoneWidth - 32, 20,
                Component.literal("Link code"));
        identityChallenge.setMaxLength(128);
        identityChallenge.setHint(Component.literal("Paste the code from /bphone link"));
        addRenderableWidget(identityChallenge);
        addRenderableWidget(Button.builder(Component.literal("Link account"), button -> claimIdentity())
                .bounds(phoneLeft + 16, phoneTop + 108, phoneWidth - 32, 20)
                .build());
        addRenderableWidget(Button.builder(Component.literal("Refresh backend"), button -> checkBackend())
                .bounds(phoneLeft + 16, phoneTop + 136, phoneWidth - 32, 20)
                .build());
        addRenderableWidget(Button.builder(Component.literal("App marketplace"), button ->
                        Minecraft.getInstance().setScreen(new BPhoneMarketplaceScreen(this)))
                .bounds(phoneLeft + 16, phoneTop + 164, phoneWidth - 32, 20)
                .build());
        addRenderableWidget(Button.builder(Component.literal("Close"), button -> onClose())
                .bounds(phoneLeft + (phoneWidth - 100) / 2, phoneTop + phoneHeight - 28, 100, 20)
                .build());
        checkBackend();
    }

    private void checkBackend() {
        setStatus("Checking BPhone backend...", true);
        NETWORK.submit(() -> {
            try (BPhoneClient client = new BPhoneClient(BPhoneConfig.BACKEND_URL.get())) {
                JsonObject response = client.health();
                String token = BPhoneConfig.ACCESS_TOKEN.get();
                if (!token.isBlank()) {
                    client.setAccessToken(token);
                    JsonArray features = new JsonArray();
                    features.add("identity.link.v1");
                    features.add("apps.runtime.v2");
                    features.add("calls.signaling.v1");
                    client.registerCapabilities(
                            BPhoneConfig.CLIENT_ID.get(),
                            "neoforge",
                            "0.1.0",
                            features
                    );
                }
                setStatus("Online: " + response.get("service").getAsString(), false);
            } catch (BPhoneException exception) {
                setStatus("Backend error " + exception.getStatusCode(), false);
            } catch (Exception exception) {
                setStatus("Offline: " + exception.getClass().getSimpleName(), false);
                BPhoneMod.LOGGER.debug("BPhone health check failed", exception);
            }
        });
    }

    private void claimIdentity() {
        String token = BPhoneConfig.ACCESS_TOKEN.get();
        if (token.isBlank()) {
            setStatus("Set accessToken in the BPhone client config first.", false);
            return;
        }
        String challenge = identityChallenge.getValue().trim();
        if (challenge.isEmpty()) {
            setStatus("Paste the code from /bphone link.", false);
            return;
        }

        setStatus("Linking Minecraft identity...", true);
        NETWORK.submit(() -> {
            try (BPhoneClient client = new BPhoneClient(BPhoneConfig.BACKEND_URL.get())) {
                client.setAccessToken(token);
                JsonObject response = client.claimIdentity(challenge);
                String minecraftName = response.getAsJsonObject("identity")
                        .get("minecraft_name").getAsString();
                Minecraft.getInstance().execute(() -> identityChallenge.setValue(""));
                setStatus("Linked: " + minecraftName, false);
            } catch (BPhoneException exception) {
                setStatus("Link failed: " + exception.getMessage(), false);
            } catch (Exception exception) {
                setStatus("Link failed: " + exception.getClass().getSimpleName(), false);
                BPhoneMod.LOGGER.warn("BPhone identity linking failed", exception);
            }
        });
    }

    private void setStatus(String message, boolean isLoading) {
        Minecraft.getInstance().execute(() -> {
            status = message;
            loading = isLoading;
        });
    }

    @Override
    public void render(GuiGraphics graphics, int mouseX, int mouseY, float partialTick) {
        renderBackground(graphics, mouseX, mouseY, partialTick);

        int phoneWidth = Math.min(240, width - 24);
        int phoneHeight = Math.min(250, height - 24);
        int phoneLeft = (width - phoneWidth) / 2;
        int phoneTop = (height - phoneHeight) / 2;

        graphics.fill(phoneLeft, phoneTop, phoneLeft + phoneWidth, phoneTop + phoneHeight, 0xF0121212);
        graphics.fill(phoneLeft + 3, phoneTop + 3, phoneLeft + phoneWidth - 3, phoneTop + 58, 0xFF246BFD);
        graphics.drawCenteredString(font, "BPhone", phoneLeft + phoneWidth / 2, phoneTop + 18, 0xFFFFFFFF);
        graphics.drawCenteredString(font, loading ? "Loading..." : status,
                phoneLeft + phoneWidth / 2, phoneTop + 42, 0xFFFFFFFF);
        graphics.drawString(font, "Minecraft account link", phoneLeft + 16, phoneTop + 68, 0xFFFFFFFF);
        super.render(graphics, mouseX, mouseY, partialTick);
    }

    @Override
    public boolean isPauseScreen() {
        return false;
    }
}
