package com.bphone.mod.client;

import com.bphone.mod.BPhoneMod;
import com.mojang.blaze3d.platform.InputConstants;
import net.minecraft.client.KeyMapping;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.network.chat.Component;
import net.minecraft.resources.ResourceLocation;
import net.neoforged.api.distmarker.Dist;
import net.neoforged.bus.api.SubscribeEvent;
import net.neoforged.fml.common.EventBusSubscriber;
import net.neoforged.neoforge.client.event.ClientTickEvent;
import net.neoforged.neoforge.client.event.RegisterKeyMappingsEvent;

@EventBusSubscriber(modid = BPhoneMod.MOD_ID, value = Dist.CLIENT)
public final class BPhoneClientEvents {
    private static final KeyMapping OPEN_PHONE = new KeyMapping(
            "key." + BPhoneMod.MOD_ID + ".open",
            InputConstants.Type.KEYSYM,
            InputConstants.KEY_P,
            "category." + BPhoneMod.MOD_ID
    );

    private BPhoneClientEvents() {
    }

    @SubscribeEvent
    public static void registerKeyMappings(RegisterKeyMappingsEvent event) {
        event.register(OPEN_PHONE);
    }

    @SubscribeEvent
    public static void onClientTick(ClientTickEvent.Post event) {
        Minecraft minecraft = Minecraft.getInstance();
        if (minecraft.player == null) {
            return;
        }
        while (OPEN_PHONE.consumeClick()) {
            if (minecraft.screen instanceof BPhoneScreen) {
                minecraft.setScreen((Screen) null);
            } else {
                minecraft.setScreen(new BPhoneScreen(Component.literal("BPhone")));
            }
        }
    }

    public static ResourceLocation icon(String name) {
        return ResourceLocation.fromNamespaceAndPath(BPhoneMod.MOD_ID, name);
    }
}
