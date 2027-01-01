package com.bphone.sdk;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.Objects;

public final class BPhoneClient implements AutoCloseable {
    private final URI baseUri;
    private final HttpClient httpClient;
    private volatile String accessToken;

    public BPhoneClient(String baseUrl) {
        this(baseUrl, HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(10))
                .build());
    }

    BPhoneClient(String baseUrl, HttpClient httpClient) {
        if (baseUrl == null || baseUrl.isBlank()) {
            throw new IllegalArgumentException("baseUrl is required");
        }
        URI uri = URI.create(baseUrl.endsWith("/") ? baseUrl : baseUrl + "/");
        if (!uri.isAbsolute()) {
            throw new IllegalArgumentException("baseUrl must be absolute");
        }
        this.baseUri = uri;
        this.httpClient = Objects.requireNonNull(httpClient, "httpClient");
    }

    public synchronized void setAccessToken(String accessToken) {
        this.accessToken = accessToken;
    }

    public JsonObject register(String username, String email, String password) throws IOException, InterruptedException {
        JsonObject body = new JsonObject();
        body.addProperty("username", username);
        body.addProperty("email", email);
        body.addProperty("password", password);
        JsonObject response = post("api/auth/register", body, null);
        if (response.has("accessToken")) {
            setAccessToken(response.get("accessToken").getAsString());
        }
        return response;
    }

    public JsonObject login(String identity, String password) throws IOException, InterruptedException {
        JsonObject body = new JsonObject();
        body.addProperty("identity", identity);
        body.addProperty("password", password);
        JsonObject response = post("api/auth/login", body, null);
        if (response.has("accessToken")) {
            setAccessToken(response.get("accessToken").getAsString());
        }
        return response;
    }

    public JsonObject registerServer(String name, String publicKey) throws IOException, InterruptedException {
        JsonObject body = new JsonObject();
        body.addProperty("name", name);
        body.addProperty("publicKey", publicKey);
        return post("api/servers/register", body, accessToken);
    }

    public JsonObject activateServer(String serverId, String credential) throws IOException, InterruptedException {
        return post("api/servers/" + serverId + "/activate", new JsonObject(), null, credential);
    }

    public JsonObject heartbeatServer(String serverId, String credential) throws IOException, InterruptedException {
        return post("api/servers/" + serverId + "/heartbeat", new JsonObject(), null, credential);
    }

    public JsonObject health() throws IOException, InterruptedException {
        HttpRequest request = HttpRequest.newBuilder(baseUri.resolve("api/health"))
                .timeout(Duration.ofSeconds(10))
                .GET()
                .build();
        return send(request);
    }

    private JsonObject post(String path, JsonObject body, String bearerToken) throws IOException, InterruptedException {
        return post(path, body, bearerToken, null);
    }

    private JsonObject post(String path, JsonObject body, String bearerToken, String serverCredential)
            throws IOException, InterruptedException {
        HttpRequest.Builder builder = HttpRequest.newBuilder(baseUri.resolve(path))
                .timeout(Duration.ofSeconds(15))
                .header("Accept", "application/json")
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(body.toString()));
        if (bearerToken != null && !bearerToken.isBlank()) {
            builder.header("Authorization", "Bearer " + bearerToken);
        }
        if (serverCredential != null && !serverCredential.isBlank()) {
            builder.header("X-BPhone-Server-Credential", serverCredential);
        }
        return send(builder.build());
    }

    private JsonObject send(HttpRequest request) throws IOException, InterruptedException {
        HttpResponse<String> response;
        try {
            response = httpClient.send(request, HttpResponse.BodyHandlers.ofString());
        } catch (IOException exception) {
            throw new IOException("Unable to reach BPhone backend at " + baseUri, exception);
        }
        JsonObject json = JsonParser.parseString(response.body()).getAsJsonObject();
        if (response.statusCode() >= 400) {
            String error = json.has("error") ? json.get("error").getAsString() : "BPhone request failed";
            throw new BPhoneException(response.statusCode(), error);
        }
        return json;
    }

    @Override
    public void close() {
        // HttpClient is thread-safe and has no required close operation in Java 21.
    }
}
