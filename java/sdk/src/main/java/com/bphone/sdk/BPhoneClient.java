package com.bphone.sdk;

import com.google.gson.JsonObject;
import com.google.gson.JsonArray;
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

    public JsonObject updateServerInfo(
            String serverId,
            String credential,
            JsonObject info
    ) throws IOException, InterruptedException {
        return post("api/servers/" + serverId + "/info", info, null, credential);
    }

    public JsonObject listServers() throws IOException, InterruptedException {
        return get("api/servers", null);
    }

    public JsonObject registerCapabilities(
            String clientId,
            String clientType,
            String clientVersion,
            JsonArray features
    ) throws IOException, InterruptedException {
        JsonObject body = new JsonObject();
        body.addProperty("clientId", clientId);
        body.addProperty("clientType", clientType);
        body.addProperty("clientVersion", clientVersion);
        body.add("features", features.deepCopy());
        return post("api/capabilities", body, accessToken);
    }

    public JsonObject negotiateCapabilities(String peerAccountId, String clientId)
            throws IOException, InterruptedException {
        JsonObject body = new JsonObject();
        body.addProperty("peerAccountId", peerAccountId);
        body.addProperty("clientId", clientId);
        return post("api/capabilities/negotiate", body, accessToken);
    }

    public JsonObject listCalls() throws IOException, InterruptedException {
        return get("api/calls", accessToken);
    }

    public JsonObject createCall(
            String recipientAccountId,
            String clientId,
            String callType,
            String offerSdp
    ) throws IOException, InterruptedException {
        JsonObject body = new JsonObject();
        body.addProperty("recipientAccountId", recipientAccountId);
        body.addProperty("clientId", clientId);
        body.addProperty("callType", callType);
        body.addProperty("offerSdp", offerSdp);
        return post("api/calls", body, accessToken);
    }

    public JsonObject answerCall(
            String callId,
            boolean accepted,
            String clientId,
            String answerSdp
    ) throws IOException, InterruptedException {
        JsonObject body = new JsonObject();
        body.addProperty("accepted", accepted);
        if (clientId != null) body.addProperty("clientId", clientId);
        if (answerSdp != null) body.addProperty("answerSdp", answerSdp);
        return post("api/calls/" + callId + "/answer", body, accessToken);
    }

    public JsonObject addIceCandidate(String callId, JsonObject candidate)
            throws IOException, InterruptedException {
        return post("api/calls/" + callId + "/candidates", candidate, accessToken);
    }

    public JsonObject listIceCandidates(String callId, long afterId)
            throws IOException, InterruptedException {
        return get("api/calls/" + callId + "/candidates?after=" + afterId, accessToken);
    }

    public JsonObject endCall(String callId) throws IOException, InterruptedException {
        return post("api/calls/" + callId + "/end", new JsonObject(), accessToken);
    }

    public JsonObject createIdentityChallenge(
            String serverId,
            String credential,
            String minecraftUuid,
            String minecraftName
    ) throws IOException, InterruptedException {
        JsonObject body = new JsonObject();
        body.addProperty("minecraftUuid", minecraftUuid);
        body.addProperty("minecraftName", minecraftName);
        return post("api/servers/" + serverId + "/identity-challenges", body, null, credential);
    }

    public JsonObject claimIdentity(String challenge) throws IOException, InterruptedException {
        JsonObject body = new JsonObject();
        body.addProperty("challenge", challenge);
        return post("api/identities/claim", body, accessToken);
    }

    public JsonObject listIdentities() throws IOException, InterruptedException {
        return get("api/identities", accessToken);
    }

    public JsonObject unlinkIdentity(String identityId) throws IOException, InterruptedException {
        return delete("api/identities/" + identityId, accessToken);
    }

    public JsonObject listMarketplaceApps() throws IOException, InterruptedException {
        return get("api/apps", null);
    }

    public JsonObject listMarketplaceApps(String serverId) throws IOException, InterruptedException {
        if (serverId == null || serverId.isBlank()) return listMarketplaceApps();
        return get("api/apps?serverId=" + serverId, null);
    }

    public JsonObject listInstalledApps() throws IOException, InterruptedException {
        return get("api/apps/installed", accessToken);
    }

    public JsonObject listInstalledApps(String serverId) throws IOException, InterruptedException {
        if (serverId == null || serverId.isBlank()) return listInstalledApps();
        return get("api/apps/installed?serverId=" + serverId, accessToken);
    }

    public JsonObject installApp(String appId) throws IOException, InterruptedException {
        return post("api/apps/" + appId + "/install", new JsonObject(), accessToken);
    }

    public JsonObject installApp(String appId, String serverId) throws IOException, InterruptedException {
        JsonObject body = new JsonObject();
        if (serverId != null && !serverId.isBlank()) body.addProperty("serverId", serverId);
        return post("api/apps/" + appId + "/install", body, accessToken);
    }

    public JsonObject installApp(String appId, String serverId, JsonArray permissions)
            throws IOException, InterruptedException {
        JsonObject body = new JsonObject();
        if (serverId != null && !serverId.isBlank()) body.addProperty("serverId", serverId);
        body.add("permissions", permissions.deepCopy());
        return post("api/apps/" + appId + "/install", body, accessToken);
    }

    public JsonObject runAppAction(String appId, JsonObject action) throws IOException, InterruptedException {
        return post("api/apps/" + appId + "/actions", action.deepCopy(), accessToken);
    }

    public JsonObject uninstallApp(String appId) throws IOException, InterruptedException {
        return delete("api/apps/" + appId + "/install", accessToken);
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

    private JsonObject get(String path, String bearerToken) throws IOException, InterruptedException {
        HttpRequest.Builder builder = HttpRequest.newBuilder(baseUri.resolve(path))
                .timeout(Duration.ofSeconds(15))
                .header("Accept", "application/json")
                .GET();
        if (bearerToken != null && !bearerToken.isBlank()) {
            builder.header("Authorization", "Bearer " + bearerToken);
        }
        return send(builder.build());
    }

    private JsonObject delete(String path, String bearerToken) throws IOException, InterruptedException {
        HttpRequest.Builder builder = HttpRequest.newBuilder(baseUri.resolve(path))
                .timeout(Duration.ofSeconds(15))
                .header("Accept", "application/json")
                .DELETE();
        if (bearerToken != null && !bearerToken.isBlank()) {
            builder.header("Authorization", "Bearer " + bearerToken);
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
        JsonObject json = response.body().isBlank()
                ? new JsonObject()
                : JsonParser.parseString(response.body()).getAsJsonObject();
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
