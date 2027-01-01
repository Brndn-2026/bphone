package com.bphone.sdk;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

class BPhoneClientTest {
    @Test
    void rejectsEmptyBaseUrl() {
        assertThrows(IllegalArgumentException.class, () -> new BPhoneClient(""));
    }

    @Test
    void exposesBackendStatusCode() {
        BPhoneException exception = new BPhoneException(401, "Invalid credentials");
        assertEquals(401, exception.getStatusCode());
        assertEquals("Invalid credentials", exception.getMessage());
    }
}
