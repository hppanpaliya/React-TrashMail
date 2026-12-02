const { MongoClient } = require("mongodb");
const config = require("../config");

let client;
let db;

async function connectWithRetry(retries = 5, delay = 5000) {
  for (let i = 0; i < retries; i++) {
    try {
      client = new MongoClient(config.mongoURL, {
        serverSelectionTimeoutMS: config.mongoServerSelectionTimeoutMS || 5000,
        connectTimeoutMS: config.mongoConnectTimeoutMS || 10000,
        socketTimeoutMS: config.mongoSocketTimeoutMS || 45000,
        maxPoolSize: config.mongoMaxPoolSize || 10,
      });

      // Observe connection-state changes so post-startup connection loss is
      // visible in logs (driver handles reconnection itself).
      client.on("serverHeartbeatFailed", (e) => console.error("MongoDB heartbeat failed:", e && e.failure));
      client.on("topologyClosed", () => console.warn("MongoDB topology closed"));

      await client.connect();
      db = client.db(config.dbName);

      // Create indexes for emails to optimize queries. Failures are logged
      // but do not prevent startup.
      try {
        await db.collection("emails").createIndex({ emailId: 1 });
        await db.collection("push_subscriptions").createIndex({ inbox: 1 });
        await db.collection("emails").createIndex({ date: -1 }); // For sorting by date
        await db.collection("emails").createIndex({ privateExpiresAt: 1 }, { sparse: true });
        await db.collection("privateMailboxes").createIndex({ ownerId: 1 });
        await db.collection("privateMailboxes").createIndex({ readerIds: 1 });
        await db.collection("outboundMailQuotas").createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
        if (config.imapEnabled) {
          await db.collection("privateMailboxes").createIndex({ "imapCredential.id": 1 }, { unique: true, sparse: true });
        }
        await db.collection("testInboxes").createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
        await db.collection("operatorMetrics").createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
      } catch (indexErr) {
        console.error("Warning: could not create emails indexes:", indexErr.message);
      }

      try {
        const grants = db.collection("inboxAccessGrants");
        await grants.createIndex({ secretHash: 1 }, { unique: true });
        await grants.createIndex({ ownerId: 1, emailId: 1 });
        await grants.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
      } catch (indexErr) {
        console.error("Warning: could not create inbox access indexes:", indexErr.message);
      }

      // Unique indexes so concurrent signups cannot create duplicate users or
      // double-spend invite codes. Failures (e.g. pre-existing duplicate data)
      // are logged but do not prevent startup.
      try {
        await db.collection("users").createIndex({ username: 1 }, { unique: true });
      } catch (indexErr) {
        console.error("Warning: could not create unique index on users.username:", indexErr.message);
      }
      try {
        await db.collection("invites").createIndex({ code: 1 }, { unique: true });
      } catch (indexErr) {
        console.error("Warning: could not create unique index on invites.code:", indexErr.message);
      }
      config.passkeyIndexesReady = false;
      try {
        await db.collection("users").createIndex({ "passkeys.credentialId": 1 }, { unique: true, sparse: true });
        await db.collection("passkeyChallenges").createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
        config.passkeyIndexesReady = true;
      } catch (indexErr) {
        console.error("Passkeys are unavailable: could not create passkey indexes:", indexErr.message);
      }

      config.oidcIndexesReady = false;
      try {
        await db.collection("users").createIndex({
          "ssoIdentity.issuer": 1, "ssoIdentity.subject": 1,
        }, { unique: true, partialFilterExpression: { "ssoIdentity.subject": { $type: "string" } } });
        await db.collection("ssoFlows").createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
        config.oidcIndexesReady = true;
      } catch (indexErr) {
        console.error("Team SSO is unavailable: could not create identity indexes:", indexErr.message);
      }

      // Idempotent inbound delivery: SMTP retries must not duplicate emails.
      // sparse so pre-existing documents without a dedupeKey are excluded.
      try {
        await db.collection("emails").createIndex({ dedupeKey: 1 }, { unique: true, sparse: true });
      } catch (indexErr) {
        console.error("Warning: could not create unique index on emails.dedupeKey:", indexErr.message);
      }
      // One webhook per inbox address.
      try {
        await db.collection("webhooks").createIndex({ emailId: 1 }, { unique: true });
      } catch (indexErr) {
        console.error("Warning: could not create unique index on webhooks.emailId:", indexErr.message);
      }

      try {
        const grants = db.collection("integrationGrants");
        await grants.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
        await grants.createIndex({ secretHash: 1 }, { unique: true });
        await grants.createIndex({ refreshHash: 1 }, { unique: true, sparse: true });
        await grants.createIndex({ ownerId: 1, _id: -1 });
        await db.collection("emails").createIndex({ emailId: 1, _id: -1 });
      } catch (indexErr) {
        console.error("Warning: could not create integration indexes:", indexErr.message);
      }

      try {
        const labels = db.collection("messageLabels");
        await labels.createIndex({ ownerId: 1, emailId: 1, labels: 1 });
        await labels.createIndex({ emailId: 1, messageId: 1 });
        await db.collection("users").createIndex({ "messageRules.emailId": 1 }, { sparse: true });
      } catch (indexErr) {
        console.error("Warning: could not create message label indexes:", indexErr.message);
      }

      console.log("Connected to MongoDB");
      return;
    } catch (err) {
      console.error(`Attempt ${i + 1} failed: ${err.message}`);
      // Close the failed client before retrying so we don't leak sockets/timers.
      if (client) {
        try {
          await client.close();
        } catch (closeErr) {
          console.error("Error closing failed MongoDB client:", closeErr.message);
        }
        client = null;
      }
      if (i === retries - 1) throw err;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}

async function connectMongoDB() {
  try {
    await connectWithRetry();
  } catch (error) {
    console.error("Error connecting to MongoDB after multiple attempts:", error);
    throw error;
  }
}

function getDB() {
  if (!db) {
    throw new Error("Database not connected. Call connectMongoDB first.");
  }
  return db;
}

async function closeMongoDB() {
  if (client) {
    try {
      await client.close();
      console.log("Closed MongoDB connection");
      db = null;
    } catch (error) {
      console.error("Error closing MongoDB connection:", error);
      throw error;
    }
  }
}

module.exports = {
  connectMongoDB,
  getDB,
  closeMongoDB,
};
