package com.bphone.mod;

import net.neoforged.neoforge.common.ModConfigSpec;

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

    public static final ModConfigSpec SPEC = BUILDER.build();

    private BPhoneConfig() {
    }
}
