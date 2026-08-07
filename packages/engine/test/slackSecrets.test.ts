import { describe, expect, it, vi } from "vitest";
import { DecryptCommand, EncryptCommand } from "@aws-sdk/client-kms";
import { GetSecretValueCommand } from "@aws-sdk/client-secrets-manager";
import { KmsSlackWebhookCipher, SecretsManagerSlackSecretProvider } from "../src/slackSecrets.js";

describe("KmsSlackWebhookCipher", () => {
  it("binds encrypted webhook data to the application, team, and channel", async () => {
    const send = vi.fn(async (command: EncryptCommand) => ({ CiphertextBlob: Uint8Array.from([1, 2, 3]) }));
    const cipher = new KmsSlackWebhookCipher("key-arn", { send } as never);

    await expect(
      cipher.encrypt("https://hooks.slack.com/services/T/B/secret", "T123", "C456"),
    ).resolves.toBe("AQID");

    expect(send.mock.calls[0]![0]).toBeInstanceOf(EncryptCommand);
    expect(send.mock.calls[0]![0].input).toMatchObject({
      KeyId: "key-arn",
      EncryptionContext: { application: "barometer", teamId: "T123", channelId: "C456" },
    });
  });

  it("uses the identical encryption context when decrypting", async () => {
    const send = vi.fn(async (command: DecryptCommand) => ({
      Plaintext: new TextEncoder().encode("https://hooks.slack.com/services/T/B/secret"),
    }));
    const cipher = new KmsSlackWebhookCipher("key-arn", { send } as never);

    await expect(cipher.decrypt("AQID", "T123", "C456")).resolves.toBe(
      "https://hooks.slack.com/services/T/B/secret",
    );
    expect(send.mock.calls[0]![0]).toBeInstanceOf(DecryptCommand);
    expect(send.mock.calls[0]![0].input.EncryptionContext).toEqual({
      application: "barometer",
      teamId: "T123",
      channelId: "C456",
    });
  });
});

describe("SecretsManagerSlackSecretProvider", () => {
  it("loads and validates the JSON secret once per warm instance", async () => {
    const send = vi.fn(async (command: GetSecretValueCommand) => ({
      SecretString: JSON.stringify({ clientSecret: "client-secret", signingSecret: "signing-secret" }),
    }));
    const provider = new SecretsManagerSlackSecretProvider("secret-arn", { send } as never);

    await expect(provider.get()).resolves.toEqual({ clientSecret: "client-secret", signingSecret: "signing-secret" });
    await expect(provider.get()).resolves.toEqual({ clientSecret: "client-secret", signingSecret: "signing-secret" });
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0]![0]).toBeInstanceOf(GetSecretValueCommand);
  });

  it("rejects missing or malformed secret values", async () => {
    const provider = new SecretsManagerSlackSecretProvider("secret-arn", {
      send: vi.fn(async () => ({ SecretString: JSON.stringify({ clientSecret: "only-one" }) })),
    } as never);
    await expect(provider.get()).rejects.toThrow();
  });
});

