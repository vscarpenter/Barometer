import { describe, expect, it, vi } from "vitest";
import type { SlackOAuthState, SlackSubscription } from "@barometer/types";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DeleteCommand, DynamoDBDocumentClient, PutCommand, QueryCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import {
  DynamoSlackSubscriptionStore,
  MemorySlackSubscriptionStore,
} from "../src/slackSubscriptionStore.js";

const NOW = "2026-08-07T12:00:00.000Z";
const STATE: SlackOAuthState = {
  stateHash: "a".repeat(64),
  providers: ["aws"],
  createdAt: NOW,
  expiresAt: 1_786_104_600,
};
const SUBSCRIPTION: SlackSubscription = {
  teamId: "T123",
  teamName: "Example",
  channelId: "C456",
  channelName: "internet-health",
  webhookCiphertext: "AQICAHciphertext",
  providers: ["aws"],
  status: "active",
  installedAt: NOW,
  updatedAt: NOW,
};

describe("MemorySlackSubscriptionStore", () => {
  it("atomically consumes OAuth state exactly once", async () => {
    const store = new MemorySlackSubscriptionStore();
    await store.putOAuthState(STATE);

    await expect(store.consumeOAuthState(STATE.stateHash, 1_786_104_100)).resolves.toEqual(STATE);
    await expect(store.consumeOAuthState(STATE.stateHash, 1_786_104_100)).resolves.toBeNull();
  });

  it("fails closed for an expired state even before DynamoDB TTL cleanup", async () => {
    const store = new MemorySlackSubscriptionStore();
    await store.putOAuthState(STATE);
    await expect(store.consumeOAuthState(STATE.stateHash, STATE.expiresAt + 1)).resolves.toBeNull();
  });

  it("upserts, filters, and deactivates subscriptions", async () => {
    const store = new MemorySlackSubscriptionStore();
    await store.putSubscription(SUBSCRIPTION);
    await expect(store.listActiveSubscriptions()).resolves.toEqual([SUBSCRIPTION]);

    await store.deactivateSubscription("T123", "C456", "webhook_revoked", "2026-08-07T12:05:00.000Z");
    await expect(store.listActiveSubscriptions()).resolves.toEqual([]);
  });

  it("deactivates every channel when a workspace uninstalls the app", async () => {
    const store = new MemorySlackSubscriptionStore();
    await store.putSubscription(SUBSCRIPTION);
    await store.putSubscription({ ...SUBSCRIPTION, channelId: "C789", channelName: "ops" });

    await expect(store.deactivateTeam("T123", "app_uninstalled", "2026-08-07T12:05:00.000Z")).resolves.toBe(2);
    await expect(store.listActiveSubscriptions()).resolves.toEqual([]);
  });
});

describe("DynamoSlackSubscriptionStore", () => {
  it("stores state under its hash with a conditional write", async () => {
    const send = vi.fn(async (_command: PutCommand) => ({}));
    const store = new DynamoSlackSubscriptionStore("subscriptions", { send } as never);

    await store.putOAuthState(STATE);

    const command = send.mock.calls[0]![0];
    expect(command).toBeInstanceOf(PutCommand);
    expect(command.input).toMatchObject({
      TableName: "subscriptions",
      ConditionExpression: "attribute_not_exists(pk)",
      Item: {
        pk: `STATE#${STATE.stateHash}`,
        sk: "STATE",
        entityType: "oauth_state",
        expiresAt: STATE.expiresAt,
      },
    });
  });

  it("atomically deletes and returns OAuth state", async () => {
    const send = vi.fn(async (command: DeleteCommand) => ({
      Attributes: {
        pk: `STATE#${STATE.stateHash}`,
        sk: "STATE",
        entityType: "oauth_state",
        ...STATE,
      },
    }));
    const store = new DynamoSlackSubscriptionStore("subscriptions", { send } as never);

    await expect(store.consumeOAuthState(STATE.stateHash, 1_786_104_100)).resolves.toEqual(STATE);
    expect(send.mock.calls[0]![0]).toBeInstanceOf(DeleteCommand);
    expect(send.mock.calls[0]![0].input).toMatchObject({ ReturnValues: "ALL_OLD" });
  });

  it("paginates the active-status index and validates returned records", async () => {
    const client = DynamoDBDocumentClient.from(
      new DynamoDBClient({ region: "us-east-1", credentials: { accessKeyId: "test", secretAccessKey: "test" } }),
    );
    const responses = [
      {
        Items: [
          {
            pk: "TEAM#T123",
            sk: "CHANNEL#C456",
            entityType: "subscription",
            activeStatus: "active",
            activeSort: `${NOW}#T123#C456`,
            ...SUBSCRIPTION,
          },
        ],
        LastEvaluatedKey: { pk: "TEAM#T123", sk: "CHANNEL#C456" },
      },
      { Items: [] },
    ];
    const send = vi.fn(async (_command: QueryCommand): Promise<Record<string, unknown> | undefined> => responses.shift());
    client.send = send as never;
    const store = new DynamoSlackSubscriptionStore("subscriptions", client);

    await expect(store.listActiveSubscriptions()).resolves.toEqual([SUBSCRIPTION]);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[0]![0]).toBeInstanceOf(QueryCommand);
    expect(send.mock.calls[0]![0].input).toMatchObject({
      IndexName: "active-status-index",
      KeyConditionExpression: "activeStatus = :active",
    });
  });

  it("removes active-index fields when deactivating a subscription", async () => {
    const send = vi.fn(async (_command: UpdateCommand) => ({}));
    const store = new DynamoSlackSubscriptionStore("subscriptions", { send } as never);

    await store.deactivateSubscription("T123", "C456", "delivery_terminal", "2026-08-07T12:05:00.000Z");

    const command = send.mock.calls[0]![0];
    expect(command).toBeInstanceOf(UpdateCommand);
    expect(command.input).toMatchObject({
      Key: { pk: "TEAM#T123", sk: "CHANNEL#C456" },
      UpdateExpression: expect.stringContaining("REMOVE activeStatus, activeSort"),
    });
  });
});
