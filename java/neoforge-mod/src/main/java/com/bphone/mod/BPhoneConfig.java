package com.bphone.mod;

import net.neoforged.neoforge.common.ModConfigSpec;

import java.util.UUID;

public final class BPhoneConfig {
    private static final ModConfigSpec.Builder BUILDER = new ModConfigSpec.Builder();

    public static final ModConfigSpec.ConfigValue<String> BACKEND_URL =
            BUILDER
                    .comment("Base URL for the standalone BPhone backend")
                    .define("backendUrl", "http://localhost:3000");

    public static final ModConfigSpec.ConfigValue<String> ACCESS_TOKEN =
            BUILDER
                    .comment("Optional account access token; do not share this value")
                    .define("accessToken", "");

    public static final ModConfigSpec.ConfigValue<String> SERVER_ID =
            BUILDER
                    .comment("Optional BPhone server ID used to enforce the server's custom app policy")
                    .define("serverId", "");

    public static final ModConfigSpec.ConfigValue<String> CLIENT_ID =
            BUILDER
                    .comment("Stable client identifier used for capability negotiation")
                    .define("clientId", UUID.randomUUID().toString());

    public static final ModConfigSpec SPEC = BUILDER.build();

    private BPhoneConfig() {
    }
}
