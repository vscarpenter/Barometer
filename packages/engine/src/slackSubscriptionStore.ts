import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  PutCommand,
  UpdateCommand,
  paginateQuery,
} from "@aws-sdk/lib-dynamodb";
import {
  SlackOAuthStateSchema,
  SlackSubscriptionSchema,
  type SlackInactiveReason,
  type SlackOAuthState,
  type SlackSubscription,
} from "@barometer/types";

const ACTIVE_INDEX = "active-status-index";

export interface SlackSubscriptionStore {
  putOAuthState(state: SlackOAuthState): Promise<void>;
  consumeOAuthState(stateHash: string, nowEpochSeconds: number): Promise<SlackOAuthState | null>;
  putSubscription(subscription: SlackSubscription): Promise<void>;
  listActiveSubscriptions(): Promise<SlackSubscription[]>;
  deactivateSubscription(
    teamId: string,
    channelId: string,
    reason: SlackInactiveReason,
    updatedAt: string,
  ): Promise<void>;
  deactivateTeam(teamId: string, reason: SlackInactiveReason, updatedAt: string): Promise<number>;
}

export class MemorySlackSubscriptionStore implements SlackSubscriptionStore {
  private readonly states = new Map<string, SlackOAuthState>();
  private readonly subscriptions = new Map<string, SlackSubscription>();

  async putOAuthState(state: SlackOAuthState): Promise<void> {
    if (this.states.has(state.stateHash)) throw new Error("OAuth state already exists");
    this.states.set(state.stateHash, structuredClone(state));
  }

  async consumeOAuthState(stateHash: string, nowEpochSeconds: number): Promise<SlackOAuthState | null> {
    const state = this.states.get(stateHash);
    this.states.delete(stateHash);
    if (!state || state.expiresAt < nowEpochSeconds) return null;
    return structuredClone(state);
  }

  async putSubscription(subscription: SlackSubscription): Promise<void> {
    this.subscriptions.set(subscriptionKey(subscription.teamId, subscription.channelId), structuredClone(subscription));
  }

  async listActiveSubscriptions(): Promise<SlackSubscription[]> {
    return [...this.subscriptions.values()]
      .filter((subscription) => subscription.status === "active")
      .map((subscription) => structuredClone(subscription));
  }

  async deactivateSubscription(
    teamId: string,
    channelId: string,
    reason: SlackInactiveReason,
    updatedAt: string,
  ): Promise<void> {
    const key = subscriptionKey(teamId, channelId);
    const existing = this.subscriptions.get(key);
    if (!existing) return;
    this.subscriptions.set(key, {
      ...existing,
      status: "inactive",
      inactiveReason: reason,
      updatedAt,
    });
  }

  async deactivateTeam(teamId: string, reason: SlackInactiveReason, updatedAt: string): Promise<number> {
    const matching = [...this.subscriptions.values()].filter(
      (subscription) => subscription.teamId === teamId && subscription.status === "active",
    );
    await Promise.all(
      matching.map((subscription) =>
        this.deactivateSubscription(subscription.teamId, subscription.channelId, reason, updatedAt),
      ),
    );
    return matching.length;
  }
}

export class DynamoSlackSubscriptionStore implements SlackSubscriptionStore {
  constructor(
    private readonly tableName: string,
    private readonly client: DynamoDBDocumentClient = DynamoDBDocumentClient.from(new DynamoDBClient({
      region: process.env.AWS_REGION ?? "us-east-1",
      maxAttempts: 3,
    }), {
      marshallOptions: { removeUndefinedValues: true },
    }),
  ) {}

  async putOAuthState(state: SlackOAuthState): Promise<void> {
    await this.client.send(
      new PutCommand({
        TableName: this.tableName,
        Item: {
          pk: statePk(state.stateHash),
          sk: "STATE",
          entityType: "oauth_state",
          ...state,
        },
        ConditionExpression: "attribute_not_exists(pk)",
      }),
    );
  }

  async consumeOAuthState(stateHash: string, nowEpochSeconds: number): Promise<SlackOAuthState | null> {
    const result = await this.client.send(
      new DeleteCommand({
        TableName: this.tableName,
        Key: { pk: statePk(stateHash), sk: "STATE" },
        ReturnValues: "ALL_OLD",
      }),
    );
    if (!result.Attributes) return null;
    const state = SlackOAuthStateSchema.parse(result.Attributes);
    return state.expiresAt < nowEpochSeconds ? null : state;
  }

  async putSubscription(subscription: SlackSubscription): Promise<void> {
    await this.client.send(
      new PutCommand({
        TableName: this.tableName,
        Item: subscriptionItem(subscription),
      }),
    );
  }

  async listActiveSubscriptions(): Promise<SlackSubscription[]> {
    const subscriptions: SlackSubscription[] = [];
    const paginator = paginateQuery(
      { client: this.client },
      {
        TableName: this.tableName,
        IndexName: ACTIVE_INDEX,
        KeyConditionExpression: "activeStatus = :active",
        ExpressionAttributeValues: { ":active": "active" },
      },
    );
    for await (const page of paginator) {
      for (const item of page.Items ?? []) subscriptions.push(SlackSubscriptionSchema.parse(item));
    }
    return subscriptions;
  }

  async deactivateSubscription(
    teamId: string,
    channelId: string,
    reason: SlackInactiveReason,
    updatedAt: string,
  ): Promise<void> {
    await this.client.send(
      new UpdateCommand({
        TableName: this.tableName,
        Key: { pk: teamPk(teamId), sk: channelSk(channelId) },
        UpdateExpression:
          "SET #status = :inactive, inactiveReason = :reason, updatedAt = :updatedAt REMOVE activeStatus, activeSort",
        ExpressionAttributeNames: { "#status": "status" },
        ExpressionAttributeValues: {
          ":inactive": "inactive",
          ":reason": reason,
          ":updatedAt": updatedAt,
        },
        ConditionExpression: "attribute_exists(pk)",
      }),
    );
  }

  async deactivateTeam(teamId: string, reason: SlackInactiveReason, updatedAt: string): Promise<number> {
    const subscriptions: SlackSubscription[] = [];
    const paginator = paginateQuery(
      { client: this.client },
      {
        TableName: this.tableName,
        KeyConditionExpression: "pk = :pk",
        ExpressionAttributeValues: { ":pk": teamPk(teamId) },
      },
    );
    for await (const page of paginator) {
      for (const item of page.Items ?? []) {
        if (item.entityType === "subscription") subscriptions.push(SlackSubscriptionSchema.parse(item));
      }
    }

    await Promise.all(
      subscriptions
        .filter((subscription) => subscription.status === "active")
        .map((subscription) =>
          this.deactivateSubscription(subscription.teamId, subscription.channelId, reason, updatedAt),
        ),
    );
    return subscriptions.filter((subscription) => subscription.status === "active").length;
  }
}

function subscriptionItem(subscription: SlackSubscription): Record<string, unknown> {
  return {
    pk: teamPk(subscription.teamId),
    sk: channelSk(subscription.channelId),
    entityType: "subscription",
    ...(subscription.status === "active"
      ? {
          activeStatus: "active",
          activeSort: `${subscription.installedAt}#${subscription.teamId}#${subscription.channelId}`,
        }
      : {}),
    ...subscription,
  };
}

function statePk(stateHash: string): string {
  return `STATE#${stateHash}`;
}

function teamPk(teamId: string): string {
  return `TEAM#${teamId}`;
}

function channelSk(channelId: string): string {
  return `CHANNEL#${channelId}`;
}

function subscriptionKey(teamId: string, channelId: string): string {
  return `${teamId}:${channelId}`;
}
