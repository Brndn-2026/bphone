package com.bphone.mod.client;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.GuiGraphics;
import net.minecraft.client.gui.components.Button;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.network.chat.Component;

import java.util.function.Consumer;

final class BPhonePermissionScreen extends Screen {
    private final Screen parent;
    private final JsonObject app;
    private final JsonArray permissions;
    private final Consumer<JsonArray> onAllow;

    BPhonePermissionScreen(Screen parent, JsonObject app, JsonArray permissions, Consumer<JsonArray> onAllow) {
        super(Component.literal("App permissions"));
        this.parent = parent;
        this.app = app;
        this.permissions = permissions.deepCopy();
        this.onAllow = onAllow;
    }

    @Override
    protected void init() {
        int panelWidth = Math.min(380, width - 24);
        int left = (width - panelWidth) / 2;
        int top = Math.max(12, (height - panelHeight()) / 2);
        int allowY = top + panelHeight() - 66;
        addRenderableWidget(Button.builder(Component.literal("Allow and install"), button -> {
            onAllow.accept(permissions.deepCopy());
            Minecraft.getInstance().setScreen(parent);
        }).bounds(left + 16, allowY, panelWidth - 32, 20).build());
        addRenderableWidget(Button.builder(Component.literal("Cancel"), button ->
                Minecraft.getInstance().setScreen(parent))
                .bounds(left + 16, allowY + 26, panelWidth - 32, 20)
                .build());
    }

    @Override
    public void render(GuiGraphics graphics, int mouseX, int mouseY, float partialTick) {
        renderBackground(graphics, mouseX, mouseY, partialTick);
        int panelWidth = Math.min(380, width - 24);
        int left = (width - panelWidth) / 2;
        int top = Math.max(12, (height - panelHeight()) / 2);
        graphics.fill(left, top, left + panelWidth, top + panelHeight(), 0xF0121212);
        graphics.drawCenteredString(font, app.get("name").getAsString(),
                left + panelWidth / 2, top + 16, 0xFFFFFFFF);
        graphics.drawString(font, "This app requests:", left + 16, top + 42, 0xFFDCE6FF);
        int y = top + 64;
        for (JsonElement permission : permissions) {
            graphics.drawWordWrap(font, Component.literal(permissionLabel(permission.getAsString())),
                    left + 20, y, panelWidth - 40, 0xFFFFFFFF);
            y += 20;
        }
        graphics.drawWordWrap(font,
                Component.literal("Only these declared BPhone actions are enabled. You can uninstall the app to revoke access."),
                left + 16, y + 4, panelWidth - 32, 0xFFB4C0D8);
        super.render(graphics, mouseX, mouseY, partialTick);
    }

    private int panelHeight() {
        return 64 + permissions.size() * 20 + 66 + 34;
    }

    private static String permissionLabel(String permission) {
        return switch (permission) {
            case "profile.read" -> "Read your BPhone profile";
            case "server.info.read" -> "Read public information for this Minecraft server";
            case "contacts.read" -> "Read your accepted BPhone contacts";
            case "messages.read" -> "Read your BPhone conversations";
            case "messages.send" -> "Send messages to your accepted contacts";
            default -> permission;
        };
    }

    @Override
    public boolean isPauseScreen() {
        return false;
    }
}
