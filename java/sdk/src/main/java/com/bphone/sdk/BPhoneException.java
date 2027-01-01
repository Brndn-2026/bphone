package com.bphone.sdk;

public final class BPhoneException extends RuntimeException {
    private final int statusCode;

    public BPhoneException(int statusCode, String message) {
        super(message);
        this.statusCode = statusCode;
    }

    public int getStatusCode() {
        return statusCode;
    }
}
