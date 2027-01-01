package com.bphone.plugin;

import com.bphone.sdk.BPhoneClient;
import com.bphone.sdk.BPhoneException;
import com.google.gson.JsonObject;
import org.bukkit.Bukkit;
import org.bukkit.command.Command;
import org.bukkit.command.CommandExecutor;
import org.bukkit.command.CommandSender;
import org.bukkit.configuration.file.FileConfiguration;
import org.bukkit.plugin.java.JavaPlugin;

import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.PublicKey;
import java.util.Base64;

public final class BPhonePlugin extends JavaPlugin implements CommandExecutor {
    private BPhoneClient client;

    @Override
    public void onEnable() {
        saveDefaultConfig();
        client = new BPhoneClient(getConfig().getString("backendUrl", "http://localhost:3000"));
        getCommand("bphone").setExecutor(this);

        if (isRegistered()) {
            activateOrHeartbeat();
        } else {
            getLogger().info("BPhone is not registered. Run /bphone register using an account token.");
        }

        long minutes = Math.max(1, getConfig().getLong("heartbeatMinutes", 5));
        Bukkit.getScheduler().runTaskTimerAsynchronously(
                this,
                task -> heartbeat(),
                20L * 60L * minutes,
                20L * 60L * minutes
        );
    }

    @Override
    public void onDisable() {
        if (client != null) {
            client.close();
        }
    }

    @Override
    public boolean onCommand(CommandSender sender, Command command, String label, String[] args) {
        if (args.length == 0) {
            sender.sendMessage("Usage: /bphone <status|register|heartbeat>");
            return true;
        }
        switch (args[0].toLowerCase()) {
            case "status" -> sender.sendMessage(statusMessage());
            case "register" -> register(sender);
            case "heartbeat" -> Bukkit.getAsyncScheduler().runNow(this, task -> heartbeat(sender));
            default -> sender.sendMessage("Usage: /bphone <status|register|heartbeat>");
        }
        return true;
    }

    private void register(CommandSender requester) {
        FileConfiguration config = getConfig();
        String accountToken = config.getString("accountAccessToken", "").trim();
        if (accountToken.isEmpty()) {
            requester.sendMessage("Set accountAccessToken in plugins/BPhone/config.yml before registering.");
            return;
        }

        requester.sendMessage("Registering server with BPhone...");
        Bukkit.getAsyncScheduler().runNow(this, scheduledTask -> {
            try {
                KeyPair keyPair = generateKeyPair();
                String publicKey = pemPublicKey(keyPair.getPublic());
                client.setAccessToken(accountToken);
                JsonObject response = client.registerServer(
                        config.getString("serverName", "Minecraft Server"),
                        publicKey
                );
                config.set("serverId", response.get("id").getAsString());
                config.set("serverCredential", response.get("credential").getAsString());
                saveConfig();

                JsonObject activation = client.activateServer(
                        response.get("id").getAsString(),
                        response.get("credential").getAsString()
                );
                if (activation.get("active").getAsBoolean()) {
                    requester.sendMessage("BPhone registration succeeded.");
                    getLogger().info("BPhone server registered and activated.");
                }
            } catch (Exception exception) {
                requester.sendMessage("BPhone registration failed: " + exceptionMessage(exception));
                getLogger().warning("BPhone registration failed: " + exceptionMessage(exception));
            }
        });
    }

    private void activateOrHeartbeat() {
        Bukkit.getAsyncScheduler().runNow(this, scheduledTask -> heartbeat());
    }

    private void heartbeat() {
        heartbeat(null);
    }

    private void heartbeat(CommandSender requester) {
        if (!isRegistered()) {
            if (requester != null) requester.sendMessage("BPhone is not registered.");
            return;
        }
        try {
            JsonObject response = client.heartbeatServer(
                    getConfig().getString("serverId"),
                    getConfig().getString("serverCredential")
            );
            if (requester != null) requester.sendMessage("BPhone heartbeat succeeded.");
        } catch (Exception exception) {
            if (requester != null) requester.sendMessage("BPhone heartbeat failed: " + exceptionMessage(exception));
            getLogger().warning("BPhone heartbeat failed: " + exceptionMessage(exception));
        }
    }

    private boolean isRegistered() {
        FileConfiguration config = getConfig();
        return !config.getString("serverId", "").isBlank()
                && !config.getString("serverCredential", "").isBlank();
    }

    private String statusMessage() {
        if (isRegistered()) {
            return "BPhone registered on this server (ID: " + getConfig().getString("serverId") + ")";
        }
        return "BPhone not registered.";
    }

    private static KeyPair generateKeyPair() throws Exception {
        KeyPairGenerator generator = KeyPairGenerator.getInstance("RSA");
        generator.initialize(2048);
        return generator.generateKeyPair();
    }

    private static String pemPublicKey(PublicKey publicKey) {
        String encoded = Base64.getMimeEncoder(64, new byte[]{'\n'})
                .encodeToString(publicKey.getEncoded());
        return "-----BEGIN PUBLIC KEY-----\n" + encoded + "\n-----END PUBLIC KEY-----";
    }

    private static String exceptionMessage(Exception exception) {
        if (exception instanceof BPhoneException bphone) {
            return bphone.getStatusCode() + " " + bphone.getMessage();
        }
        return exception.getMessage() == null ? exception.getClass().getSimpleName() : exception.getMessage();
    }
}
