package com.bphone.plugin;

import com.bphone.sdk.BPhoneClient;
import com.bphone.sdk.BPhoneException;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import org.bukkit.Bukkit;
import org.bukkit.OfflinePlayer;
import org.bukkit.World;
import org.bukkit.command.Command;
import org.bukkit.command.CommandExecutor;
import org.bukkit.command.CommandSender;
import org.bukkit.configuration.file.FileConfiguration;
import org.bukkit.entity.Player;
import org.bukkit.plugin.RegisteredServiceProvider;
import org.bukkit.plugin.java.JavaPlugin;

import java.lang.reflect.Method;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.PublicKey;
import java.util.Base64;
import java.util.UUID;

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
            sender.sendMessage("Usage: /bphone <status|register|heartbeat|info|player|link>");
            return true;
        }
        if (args[0].equalsIgnoreCase("link")) {
            if (!sender.hasPermission("bphone.link")) {
                sender.sendMessage("You do not have permission to link your Minecraft account.");
            } else if (sender instanceof Player player) {
                createIdentityLink(player);
            } else {
                sender.sendMessage("Only a player can link a Minecraft account.");
            }
            return true;
        }
        if (!sender.hasPermission("bphone.admin")) {
            sender.sendMessage("You do not have permission to manage BPhone.");
            return true;
        }
        switch (args[0].toLowerCase()) {
            case "status" -> sender.sendMessage(statusMessage());
            case "register" -> register(sender);
            case "heartbeat" -> heartbeat(sender);
            case "info" -> sendServerInfo(sender);
            case "player" -> {
                if (args.length < 2) {
                    sender.sendMessage("Usage: /bphone player <online-player>");
                } else {
                    sendPlayerInfo(sender, args[1]);
                }
            }
            default -> sender.sendMessage("Usage: /bphone <status|register|heartbeat|info|player|link>");
        }
        return true;
    }

    private void createIdentityLink(Player player) {
        if (!isRegistered()) {
            player.sendMessage("This server is not connected to BPhone yet.");
            return;
        }

        UUID playerId = player.getUniqueId();
        String playerName = player.getName();
        Bukkit.getAsyncScheduler().runNow(this, task -> {
            try {
                JsonObject response = client.createIdentityChallenge(
                        getConfig().getString("serverId"),
                        getConfig().getString("serverCredential"),
                        playerId.toString(),
                        playerName
                );
                String challenge = response.get("challenge").getAsString();
                sendPlayerMessage(player, "BPhone link code: " + challenge);
                sendPlayerMessage(player, "Open the BPhone mod, paste this code, and select Link account. It expires in 10 minutes.");
            } catch (Exception exception) {
                String message = "Could not create a BPhone link code: " + exceptionMessage(exception);
                sendPlayerMessage(player, message);
                getLogger().warning("Unable to create a Minecraft identity link challenge: " + exceptionMessage(exception));
            }
        });
    }

    private void sendPlayerMessage(Player player, String message) {
        Bukkit.getScheduler().runTask(this, () -> {
            if (player.isOnline()) {
                player.sendMessage(message);
            }
        });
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
            sendRequester(requester, "BPhone is not registered.");
            return;
        }
        Bukkit.getScheduler().runTask(this, () -> {
            JsonObject info = captureServerInfo();
            Bukkit.getAsyncScheduler().runNow(this, task -> sendHeartbeat(requester, info));
        });
    }

    private void sendHeartbeat(CommandSender requester, JsonObject info) {
        try {
            String serverId = getConfig().getString("serverId");
            String credential = getConfig().getString("serverCredential");
            client.heartbeatServer(serverId, credential);
            client.updateServerInfo(serverId, credential, info);
            sendRequester(requester, "BPhone heartbeat and server info update succeeded.");
        } catch (Exception exception) {
            sendRequester(requester, "BPhone heartbeat failed: " + exceptionMessage(exception));
            getLogger().warning("BPhone heartbeat failed: " + exceptionMessage(exception));
        }
    }

    private JsonObject captureServerInfo() {
        JsonObject info = new JsonObject();
        info.addProperty("playerCount", Bukkit.getOnlinePlayers().size());
        info.addProperty("maxPlayers", Bukkit.getMaxPlayers());
        info.addProperty("gameVersion", Bukkit.getBukkitVersion());
        info.addProperty("motd", Bukkit.getMotd());
        JsonArray worlds = new JsonArray();
        Bukkit.getWorlds().stream()
                .map(World::getName)
                .sorted()
                .limit(20)
                .forEach(worlds::add);
        info.add("worlds", worlds);
        return info;
    }

    private void sendServerInfo(CommandSender sender) {
        JsonObject info = captureServerInfo();
        sender.sendMessage("Players: " + info.get("playerCount").getAsInt()
                + " / " + info.get("maxPlayers").getAsInt());
        sender.sendMessage("Version: " + info.get("gameVersion").getAsString());
        sender.sendMessage("MOTD: " + info.get("motd").getAsString());
        sender.sendMessage("Worlds: " + String.join(", ",
                info.getAsJsonArray("worlds").asList().stream()
                        .map(element -> element.getAsString())
                        .toList()));
    }

    private void sendPlayerInfo(CommandSender sender, String playerName) {
        Player player = Bukkit.getPlayerExact(playerName);
        if (player == null) {
            sender.sendMessage("That player is not online.");
            return;
        }
        sender.sendMessage("Player: " + player.getName() + " (" + player.getUniqueId() + ")");
        sender.sendMessage("LuckPerms permission bphone.admin: "
                + player.hasPermission("bphone.admin")
                + (Bukkit.getPluginManager().isPluginEnabled("LuckPerms") ? " (LuckPerms active)" : ""));
        sender.sendMessage("Vault balance: " + vaultBalance(player));
        sender.sendMessage("Placeholders: " + expandPlaceholders(player,
                "%player_name% | %luckperms_primary_group_name% | %vault_eco_balance%"));
    }

    private String vaultBalance(Player player) {
        if (!Bukkit.getPluginManager().isPluginEnabled("Vault")) return "Vault not installed";
        try {
            ClassLoader loader = Bukkit.getPluginManager().getPlugin("Vault").getClass().getClassLoader();
            @SuppressWarnings("unchecked")
            Class<Object> economyType = (Class<Object>) Class.forName(
                    "net.milkbowl.vault.economy.Economy", false, loader);
            RegisteredServiceProvider<Object> registration =
                    Bukkit.getServicesManager().getRegistration(economyType);
            if (registration == null) return "No economy provider registered";
            Object economy = registration.getProvider();
            Method balanceMethod = economyType.getMethod("getBalance", OfflinePlayer.class);
            Method formatMethod = economyType.getMethod("format", double.class);
            double balance = (double) balanceMethod.invoke(economy, player);
            return (String) formatMethod.invoke(economy, balance);
        } catch (ReflectiveOperationException exception) {
            getLogger().warning("Vault integration failed: " + exception.getMessage());
            return "Vault integration unavailable";
        }
    }

    private String expandPlaceholders(Player player, String text) {
        if (!Bukkit.getPluginManager().isPluginEnabled("PlaceholderAPI")) return "PlaceholderAPI not installed";
        try {
            ClassLoader loader = Bukkit.getPluginManager().getPlugin("PlaceholderAPI").getClass().getClassLoader();
            Class<?> placeholderApi = Class.forName("me.clip.placeholderapi.PlaceholderAPI", false, loader);
            Method method = placeholderApi.getMethod("setPlaceholders", OfflinePlayer.class, String.class);
            return (String) method.invoke(null, player, text);
        } catch (ReflectiveOperationException exception) {
            getLogger().warning("PlaceholderAPI integration failed: " + exception.getMessage());
            return "PlaceholderAPI integration unavailable";
        }
    }

    private void sendRequester(CommandSender requester, String message) {
        if (requester == null) return;
        Bukkit.getScheduler().runTask(this, () -> requester.sendMessage(message));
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
