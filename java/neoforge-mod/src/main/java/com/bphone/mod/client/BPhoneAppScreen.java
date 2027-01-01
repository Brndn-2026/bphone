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
import net.minecraft.client.gui.components.EditBox;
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
    private String actionOutput = "";
    private boolean loading;
    private int pageIndex;
    private JsonArray conversations = new JsonArray();
    private JsonArray threadMessages = new JsonArray();
    private String contactAccountId;
    private String contactName;
    private EditBox messageInput;

    public BPhoneAppScreen(Screen parent, JsonObject app) {
        super(Component.literal(app.get("name").getAsString()));
        this.parent = parent;
        this.app = app;
    }

    private static String jsonValue(JsonObject object, String property) {
        JsonElement value = object.get(property);
        return value == null || value.isJsonNull() ? "Unavailable" : value.getAsString();
    }

    @Override
    protected void init() {
        rebuildAppWidgets();
    }

    private void rebuildAppWidgets() {
        clearWidgets();
        int phoneWidth = Math.min(360, width - 24);
        int phoneHeight = Math.min(380, height - 24);
        int phoneLeft = (width - phoneWidth) / 2;
        int phoneTop = (height - phoneHeight) / 2;
        JsonArray pages = pages();

        if (pages != null && pages.size() > 1) {
            addRenderableWidget(Button.builder(Component.literal("‹"), button -> {
                pageIndex = (pageIndex + pages.size() - 1) % pages.size();
                actionOutput = "";
                rebuildAppWidgets();
            }).bounds(phoneLeft + 16, phoneTop + 72, 28, 20).build());
            addRenderableWidget(Button.builder(Component.literal("›"), button -> {
                pageIndex = (pageIndex + 1) % pages.size();
                actionOutput = "";
                rebuildAppWidgets();
            }).bounds(phoneLeft + phoneWidth - 44, phoneTop + 72, 28, 20).build());
        }

        int actionIndex = 0;
        JsonObject page = currentPage();
        if (page != null && page.has("blocks")) {
            for (JsonElement element : page.getAsJsonArray("blocks")) {
                JsonObject block = element.getAsJsonObject();
                if (!block.has("action") || actionIndex >= 4) continue;
                JsonObject action = block.getAsJsonObject("action");
                if ("navigate".equals(action.get("type").getAsString())) {
                    String pageId = action.get("pageId").getAsString();
                    addActionButton(block.get("label").getAsString(),
                            phoneLeft, phoneTop, actionIndex++, () -> navigate(pageId));
                } else {
                    String actionName = action.get("type").getAsString();
                    addActionButton(block.get("label").getAsString(),
                            phoneLeft, phoneTop, actionIndex++, () -> runNativeAction(actionName));
                }
            }
        }

        int conversationIndex = 0;
        for (JsonElement element : conversations) {
            if (conversationIndex >= 3) break;
            JsonObject conversation = element.getAsJsonObject();
            int rowY = phoneTop + 206 + conversationIndex * 20;
            String name = displayName(conversation);
            addRenderableWidget(Button.builder(Component.literal("Chat: " + truncate(name, 22)),
                            button -> openConversation(conversation))
                    .bounds(phoneLeft + 16, rowY, phoneWidth - 32, 20)
                    .build());
            conversationIndex++;
        }

        if (contactAccountId != null) {
            messageInput = new EditBox(font, phoneLeft + 16, phoneTop + phoneHeight - 60,
                    phoneWidth - 100, 20, Component.literal("Message"));
            messageInput.setMaxLength(2000);
            messageInput.setHint(Component.literal("Write a message"));
            addRenderableWidget(messageInput);
            addRenderableWidget(Button.builder(Component.literal("Send"), button -> sendMessage())
                    .bounds(phoneLeft + phoneWidth - 76, phoneTop + phoneHeight - 60, 60, 20)
                    .build());
        } else {
            messageInput = null;
        }

        Button removeButton = Button.builder(Component.literal("Remove app"), button -> uninstall())
                .bounds(phoneLeft + 16, phoneTop + phoneHeight - 32, 110, 20)
                .build();
        removeButton.active = !loading;
        addRenderableWidget(removeButton);
        addRenderableWidget(Button.builder(Component.literal("Back"), button -> onClose())
                .bounds(phoneLeft + phoneWidth - 96, phoneTop + phoneHeight - 32, 80, 20)
                .build());
    }

    private void addActionButton(String label, int left, int top, int index, Runnable action) {
        addRenderableWidget(Button.builder(Component.literal(truncate(label, 30)), button -> action.run())
                .bounds(left + 16, top + 112 + index * 24, Math.min(328, width - 56), 20)
                .build());
    }

    private JsonArray pages() {
        JsonObject manifest = app.getAsJsonObject("manifest");
        return manifest != null && manifest.has("schemaVersion")
                && manifest.get("schemaVersion").getAsInt() == 2
                ? manifest.getAsJsonArray("pages")
                : null;
    }

    private JsonObject currentPage() {
        JsonArray pages = pages();
        if (pages == null || pages.isEmpty()) return null;
        pageIndex = Math.max(0, Math.min(pageIndex, pages.size() - 1));
        return pages.get(pageIndex).getAsJsonObject();
    }

    private void navigate(String pageId) {
        JsonArray pages = pages();
        if (pages == null) return;
        for (int index = 0; index < pages.size(); index++) {
            if (pageId.equals(pages.get(index).getAsJsonObject().get("id").getAsString())) {
                pageIndex = index;
                actionOutput = "";
                conversations = new JsonArray();
                threadMessages = new JsonArray();
                contactAccountId = null;
                rebuildAppWidgets();
                return;
            }
        }
    }

    private void runNativeAction(String actionName) {
        if (actionName.equals("messages")) {
            JsonObject request = new JsonObject();
            request.addProperty("action", "conversations");
            runAction(request, "Loading conversations...");
            return;
        }
        JsonObject request = new JsonObject();
        request.addProperty("action", actionName);
        if (actionName.equals("server-info")) {
            String serverId = BPhoneConfig.SERVER_ID.get().trim();
            if (serverId.isBlank()) {
                status = "Set serverId in BPhone config to use server info.";
                return;
            }
            request.addProperty("serverId", serverId);
        }
        runAction(request, "Loading " + actionName + "...");
    }

    private void runAction(JsonObject request, String loadingMessage) {
        String token = BPhoneConfig.ACCESS_TOKEN.get();
        if (token.isBlank()) {
            status = "Set accessToken in the BPhone client config first.";
            return;
        }
        loading = true;
        status = loadingMessage;
        rebuildAppWidgets();
        NETWORK.submit(() -> {
            try (BPhoneClient client = new BPhoneClient(BPhoneConfig.BACKEND_URL.get())) {
                client.setAccessToken(token);
                JsonObject response = client.runAppAction(app.get("id").getAsString(), request);
                JsonObject result = response.getAsJsonObject("result");
                Minecraft.getInstance().execute(() -> acceptActionResult(request, result));
            } catch (BPhoneException exception) {
                Minecraft.getInstance().execute(() -> {
                    status = "Action failed: " + exception.getMessage();
                    loading = false;
                    rebuildAppWidgets();
                });
            } catch (Exception exception) {
                Minecraft.getInstance().execute(() -> {
                    status = "Action failed.";
                    loading = false;
                    rebuildAppWidgets();
                });
                BPhoneMod.LOGGER.warn("Unable to run BPhone app action", exception);
            }
        });
    }

    private void acceptActionResult(JsonObject request, JsonObject result) {
        String action = request.get("action").getAsString();
        if (action.equals("conversations")) {
            conversations = result.getAsJsonArray("conversations");
            contactAccountId = null;
            threadMessages = new JsonArray();
            actionOutput = conversations.isEmpty() ? "No conversations yet." : "";
            status = conversations.isEmpty() ? "No conversations." : "Choose a conversation below.";
        } else if (action.equals("conversation")) {
            threadMessages = result.getAsJsonArray("messages");
            actionOutput = formatMessages(threadMessages);
        } else if (action.equals("contacts")) {
            actionOutput = formatContacts(result.getAsJsonArray("contacts"));
        } else if (action.equals("profile")) {
            JsonObject account = result.getAsJsonObject("account");
            actionOutput = account.get("display_name").isJsonNull()
                    ? "@" + account.get("username").getAsString()
                    : account.get("display_name").getAsString() + "  @" + account.get("username").getAsString();
        } else if (action.equals("server-info")) {
            JsonObject server = result.getAsJsonObject("server");
            actionOutput = jsonValue(server, "name") + "\n"
                    + jsonValue(server, "player_count") + " / "
                    + jsonValue(server, "max_players") + " players\n"
                    + jsonValue(server, "game_version") + "\n"
                    + jsonValue(server, "motd");
        } else if (action.equals("send-message")) {
            actionOutput = "Message sent.";
            openConversationById(contactAccountId, contactName);
        }
        if (!action.equals("conversations")) status = "Action complete.";
        loading = false;
        rebuildAppWidgets();
    }

    private void openConversation(JsonObject conversation) {
        contactAccountId = conversation.get("contact_account_id").getAsString();
        contactName = displayName(conversation);
        JsonObject request = new JsonObject();
        request.addProperty("action", "conversation");
        request.addProperty("contactAccountId", contactAccountId);
        runAction(request, "Loading conversation...");
    }

    private void openConversationById(String accountId, String name) {
        if (accountId == null) return;
        contactAccountId = accountId;
        contactName = name;
        JsonObject request = new JsonObject();
        request.addProperty("action", "conversation");
        request.addProperty("contactAccountId", accountId);
        runAction(request, "Refreshing conversation...");
    }

    private void sendMessage() {
        if (messageInput == null || messageInput.getValue().trim().isEmpty() || contactAccountId == null) return;
        JsonObject request = new JsonObject();
        request.addProperty("action", "send-message");
        request.addProperty("contactAccountId", contactAccountId);
        request.addProperty("content", messageInput.getValue().trim());
        runAction(request, "Sending message...");
    }

    private static String formatContacts(JsonArray contacts) {
        StringBuilder result = new StringBuilder("Accepted contacts:\n");
        for (JsonElement element : contacts) {
            JsonObject contact = element.getAsJsonObject();
            result.append("• @").append(contact.get("username").getAsString()).append('\n');
        }
        return contacts.isEmpty() ? "No accepted contacts." : result.toString();
    }

    private static String formatMessages(JsonArray messages) {
        StringBuilder result = new StringBuilder();
        int first = Math.max(0, messages.size() - 5);
        for (int index = first; index < messages.size(); index++) {
            JsonObject message = messages.get(index).getAsJsonObject();
            result.append(message.get("content").getAsString()).append('\n');
        }
        return result.isEmpty() ? "No messages yet." : result.toString();
    }

    private static String displayName(JsonObject account) {
        return account.has("display_name") && !account.get("display_name").isJsonNull()
                ? account.get("display_name").getAsString()
                : account.get("username").getAsString();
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
                    rebuildAppWidgets();
                });
            } catch (Exception exception) {
                Minecraft.getInstance().execute(() -> {
                    status = "Remove failed.";
                    loading = false;
                    rebuildAppWidgets();
                });
                BPhoneMod.LOGGER.warn("Unable to remove BPhone app", exception);
            }
        });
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
        graphics.drawCenteredString(font, app.get("name").getAsString(),
                phoneLeft + phoneWidth / 2, phoneTop + 16, 0xFFFFFFFF);
        graphics.drawString(font, "v" + app.get("version").getAsString()
                        + " by " + app.get("developer").getAsString(),
                phoneLeft + 16, phoneTop + 70, 0xFFB4C0D8);

        JsonObject page = currentPage();
        if (page == null) {
            JsonObject legacyPage = app.getAsJsonObject("manifest").getAsJsonArray("pages")
                    .get(0).getAsJsonObject();
            graphics.drawString(font, "Page: " + legacyPage.get("title").getAsString(),
                    phoneLeft + 16, phoneTop + 92, 0xFFFFFFFF);
            graphics.drawWordWrap(font, Component.literal(legacyPage.get("body").getAsString()),
                    phoneLeft + 16, phoneTop + 116, phoneWidth - 32, 0xFFFFFFFF);
        } else {
            graphics.drawCenteredString(font, page.get("title").getAsString(),
                    phoneLeft + phoneWidth / 2, phoneTop + 78, 0xFFFFFFFF);
            int textY = phoneTop + 98;
            for (JsonElement element : page.getAsJsonArray("blocks")) {
                JsonObject block = element.getAsJsonObject();
                if ("text".equals(block.get("type").getAsString())) {
                    graphics.drawWordWrap(font, Component.literal(block.get("text").getAsString()),
                            phoneLeft + 16, textY, phoneWidth - 32, 0xFFFFFFFF);
                    textY += 24;
                }
            }
            if (contactName != null) {
                graphics.drawString(font, "Chat with " + truncate(contactName, 28),
                        phoneLeft + 16, phoneTop + phoneHeight - 86, 0xFFB4C0D8);
            }
        }
        if (!actionOutput.isEmpty()) {
            graphics.drawWordWrap(font, Component.literal(actionOutput),
                    phoneLeft + 16, phoneTop + phoneHeight - 138, phoneWidth - 32, 0xFFDCE6FF);
        }
        if (!status.isEmpty()) {
            graphics.drawWordWrap(font, Component.literal(status),
                    phoneLeft + 16, phoneTop + phoneHeight - 108, phoneWidth - 32, 0xFFFFC4C4);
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
