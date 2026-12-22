import type {
  OAuthClientInformationMixed,
  OAuthClientMetadata,
  OAuthClientProvider,
  OAuthDiscoveryState,
  OAuthTokens,
} from "@modelcontextprotocol/client";
import type { CancellationToken, Notifier, SecretStore } from "../ports";
import { noopNotifier } from "../ports";

export interface CallbackResult {
  code?: string;
  state?: string | null;
  error?: string;
  /** RFC 9207 issuer from the authorization response, when sent. */
  iss?: string;
}

/** The checked authorization code and the RFC 9207 issuer that came with it. */
export interface CallbackCode {
  code: string;
  iss?: string;
}

/**
 * The piece that receives the OAuth redirect. Desktop uses a loopback HTTP
 * server; the web build uses a VS Code URI handler. Both satisfy this shape so
 * the provider and token storage stay identical.
 */
export interface OAuthCallback {
  readonly url: string;
  waitForCode(
    expectedState: string | undefined,
    token?: CancellationToken,
  ): Promise<CallbackCode>;
  close(): void;
}

interface StoredCredentials {
  /**
   * The exact server URL these credentials belong to. Checked before tokens
   * are returned, so a credential can never be used for a different server
   * even if two server URLs were to share a storage key.
   */
  serverUrl?: string;
  clientInformation?: OAuthClientInformationMixed;
  /** The callback URL this client was registered with. */
  clientRedirectUrl?: string;
  tokens?: OAuthTokens;
  codeVerifier?: string;
  /**
   * RFC 9728 / RFC 8414 discovery results. Persisted with the PKCE verifier so
   * the callback leg can verify the authorization server and issuer without
   * discovering again.
   */
  discoveryState?: OAuthDiscoveryState;
}

/**
 * Generates the OAuth `state` without importing `node:crypto`, so the same
 * provider runs in the desktop extension host and in the web worker. The web
 * worker and Node 20+ both expose `globalThis.crypto`.
 */
function randomHex(byteLength: number): string {
  const bytes = new Uint8Array(byteLength);
  const webCrypto = (
    globalThis as {
      crypto?: { getRandomValues?: (array: Uint8Array) => Uint8Array };
    }
  ).crypto;
  if (!webCrypto?.getRandomValues) {
    throw new Error("No secure random source is available");
  }
  webCrypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * The storage key used before the full URL was adopted. FNV-1a over the
 * server origin and path (no query), so the web bundle never needed
 * `node:crypto`. Kept only so existing credentials can migrate; it is not a
 * secret and never protects the tokens.
 */
export function legacyOAuthStorageKey(serverUrl: URL): string {
  const input = `${serverUrl.origin}${serverUrl.pathname}`;
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `mcp-inspector.oauth.${(hash >>> 0).toString(16)}`;
}

/**
 * A stable key per full server URL: origin, path, and query. The query is
 * included so servers scoped by query parameter (for example `?tenant=a`)
 * do not share credentials. SecretStorage keys are arbitrary strings, so the
 * URL's `/`, `?`, `&`, and `=` characters are stored as-is.
 */
export function oauthStorageKey(serverUrl: URL): string {
  return `mcp-inspector.oauth.${serverUrl.href}`;
}

/**
 * Stores client registration, tokens, and the PKCE verifier in SecretStorage,
 * scoped to the full server URL (origin, path, and query). Nothing is written
 * to workspace files or webview state. Works on desktop and in VS Code for the
 * Web, where SecretStorage uses the browser's encrypted storage.
 */
export class SecretStorageOAuthProvider implements OAuthClientProvider {
  private expectedState: string | undefined;

  constructor(
    private readonly secrets: SecretStore,
    private readonly serverUrl: URL,
    private readonly callback: OAuthCallback,
    private readonly notifier: Notifier = noopNotifier,
  ) {}

  get redirectUrl(): string {
    return this.callback.url;
  }

  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: "MCP Inspector for VS Code",
      redirect_uris: [this.callback.url],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    };
  }

  get stateValue(): string | undefined {
    return this.expectedState;
  }

  state(): string {
    this.expectedState = randomHex(16);
    return this.expectedState;
  }

  async clientInformation(): Promise<OAuthClientInformationMixed | undefined> {
    const stored = await this.read();
    // A registered client is bound to the redirect URI it was created with.
    // The web callback carries a per-session VS Code target, so a client from
    // an earlier session (or from a direct connection) no longer matches and
    // the authorization server would reject it with invalid_redirect_uri.
    if (stored.clientRedirectUrl !== this.callback.url) {
      return undefined;
    }
    return stored.clientInformation;
  }

  async saveClientInformation(clientInformation: OAuthClientInformationMixed): Promise<void> {
    await this.update({ clientInformation, clientRedirectUrl: this.callback.url });
  }

  async tokens(): Promise<OAuthTokens | undefined> {
    return (await this.read()).tokens;
  }

  async saveTokens(tokens: OAuthTokens): Promise<void> {
    await this.update({ tokens });
  }

  async saveCodeVerifier(codeVerifier: string): Promise<void> {
    await this.update({ codeVerifier });
  }

  async codeVerifier(): Promise<string> {
    const verifier = (await this.read()).codeVerifier;
    if (!verifier) {
      throw new Error("No PKCE verifier saved for this server");
    }
    return verifier;
  }

  async saveDiscoveryState(discoveryState: OAuthDiscoveryState): Promise<void> {
    await this.update({ discoveryState });
  }

  async discoveryState(): Promise<OAuthDiscoveryState | undefined> {
    return (await this.read()).discoveryState;
  }

  async redirectToAuthorization(authorizationUrl: URL): Promise<void> {
    await this.notifier.openExternal(authorizationUrl.toString());
  }

  async invalidateCredentials(
    scope: "all" | "client" | "tokens" | "verifier" | "discovery",
  ): Promise<void> {
    if (scope === "all") {
      await this.secrets.delete(this.storageKey());
      await this.secrets.delete(legacyOAuthStorageKey(this.serverUrl));
      return;
    }
    const stored = await this.read();
    if (scope === "client") {
      delete stored.clientInformation;
      delete stored.clientRedirectUrl;
    } else if (scope === "tokens") {
      delete stored.tokens;
    } else if (scope === "verifier") {
      delete stored.codeVerifier;
    } else if (scope === "discovery") {
      delete stored.discoveryState;
    }
    await this.write(stored);
  }

  private storageKey(): string {
    return oauthStorageKey(this.serverUrl);
  }

  private async read(): Promise<StoredCredentials> {
    const raw = await this.secrets.get(this.storageKey());
    if (raw) {
      const stored = this.parse(raw);
      // Refuse credentials that name a different server, so a shared key can
      // never hand one server's token to another.
      if (stored.serverUrl && stored.serverUrl !== this.serverUrl.href) {
        return {};
      }
      return stored;
    }

    // Migrate credentials written by versions that hashed origin + pathname.
    // The first read moves the entry to the full-URL key and removes the old
    // one, so both the desktop and web providers upgrade in place.
    const legacyKey = legacyOAuthStorageKey(this.serverUrl);
    const legacyRaw = await this.secrets.get(legacyKey);
    if (!legacyRaw) {
      return {};
    }
    const migrated: StoredCredentials = {
      ...this.parse(legacyRaw),
      serverUrl: this.serverUrl.href,
    };
    await this.secrets.store(this.storageKey(), JSON.stringify(migrated));
    await this.secrets.delete(legacyKey);
    return migrated;
  }

  private parse(raw: string): StoredCredentials {
    try {
      return JSON.parse(raw) as StoredCredentials;
    } catch {
      return {};
    }
  }

  private async update(patch: Partial<StoredCredentials>): Promise<void> {
    const stored = await this.read();
    await this.write({ ...stored, ...patch });
  }

  private async write(stored: StoredCredentials): Promise<void> {
    await this.secrets.store(
      this.storageKey(),
      JSON.stringify({ ...stored, serverUrl: this.serverUrl.href }),
    );
  }
}

export function supportsOAuth(serverUrl: string | undefined): boolean {
  if (!serverUrl) {
    return false;
  }
  try {
    return new URL(serverUrl).protocol === "https:";
  } catch {
    return false;
  }
}
