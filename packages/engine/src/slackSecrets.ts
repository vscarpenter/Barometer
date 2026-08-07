import { DecryptCommand, EncryptCommand, KMSClient } from "@aws-sdk/client-kms";
import { GetSecretValueCommand, SecretsManagerClient } from "@aws-sdk/client-secrets-manager";
import { SlackAppSecretSchema, type SlackAppSecret } from "@barometer/types";
import { isSlackIncomingWebhookUrl } from "./slackOAuth.js";

export interface SlackWebhookCipher {
  encrypt(webhookUrl: string, teamId: string, channelId: string): Promise<string>;
  decrypt(ciphertext: string, teamId: string, channelId: string): Promise<string>;
}

export class KmsSlackWebhookCipher implements SlackWebhookCipher {
  constructor(
    private readonly keyId: string,
    private readonly client: KMSClient = new KMSClient({
      region: process.env.AWS_REGION ?? "us-east-1",
      maxAttempts: 3,
    }),
  ) {}

  async encrypt(webhookUrl: string, teamId: string, channelId: string): Promise<string> {
    if (!isSlackIncomingWebhookUrl(webhookUrl)) throw new Error("Refusing to encrypt a non-Slack webhook URL");
    const result = await this.client.send(
      new EncryptCommand({
        KeyId: this.keyId,
        Plaintext: new TextEncoder().encode(webhookUrl),
        EncryptionContext: encryptionContext(teamId, channelId),
      }),
    );
    if (!result.CiphertextBlob) throw new Error("KMS Encrypt returned no ciphertext");
    return Buffer.from(result.CiphertextBlob).toString("base64");
  }

  async decrypt(ciphertext: string, teamId: string, channelId: string): Promise<string> {
    const result = await this.client.send(
      new DecryptCommand({
        KeyId: this.keyId,
        CiphertextBlob: Buffer.from(ciphertext, "base64"),
        EncryptionContext: encryptionContext(teamId, channelId),
      }),
    );
    if (!result.Plaintext) throw new Error("KMS Decrypt returned no plaintext");
    const webhookUrl = new TextDecoder().decode(result.Plaintext);
    if (!isSlackIncomingWebhookUrl(webhookUrl)) throw new Error("Decrypted value was not a Slack webhook URL");
    return webhookUrl;
  }
}

export interface SlackAppSecretProvider {
  get(): Promise<SlackAppSecret>;
}

export class SecretsManagerSlackSecretProvider implements SlackAppSecretProvider {
  private cached?: Promise<SlackAppSecret>;

  constructor(
    private readonly secretId: string,
    private readonly client: SecretsManagerClient = new SecretsManagerClient({
      region: process.env.AWS_REGION ?? "us-east-1",
      maxAttempts: 3,
    }),
  ) {}

  get(): Promise<SlackAppSecret> {
    this.cached ??= this.load().catch((error: unknown) => {
      this.cached = undefined;
      throw error;
    });
    return this.cached;
  }

  private async load(): Promise<SlackAppSecret> {
    const result = await this.client.send(new GetSecretValueCommand({ SecretId: this.secretId }));
    if (!result.SecretString) throw new Error("Slack app secret has no SecretString value");
    return SlackAppSecretSchema.parse(JSON.parse(result.SecretString));
  }
}

function encryptionContext(teamId: string, channelId: string): Record<string, string> {
  return { application: "barometer", teamId, channelId };
}
