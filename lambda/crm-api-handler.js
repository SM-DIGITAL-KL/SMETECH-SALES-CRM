"use strict";

const { webcrypto } = require("crypto");
if (!globalThis.crypto) globalThis.crypto = webcrypto;

const REGION = process.env.AWS_REGION || "us-east-1";
const USERS_TABLE = process.env.USERS_TABLE || "smetech-crm-users";
const LEADS_TABLE = process.env.LEADS_TABLE || "smetech-crm-leads";

const LEAD_FIELDS = [
  "serialNumber",
  "date",
  "customerName",
  "zone",
  "customerNumber",
  "assignee",
  "langage",
  "callStatus",
  "leadStatus",
  "service",
  "notes",
  "proposalStatus",
  "nextFollowUpDate",
  "followupStatus",
  "followUpNote"
];

let awsClientPromise = null;

async function getAwsClient() {
  if (!awsClientPromise) {
    awsClientPromise = import("aws4fetch").then((m) => {
      return new m.AwsClient({
        accessKeyId: process.env.AWS_ACCESS_KEY_ID,
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
        sessionToken: process.env.AWS_SESSION_TOKEN
      });
    });
  }
  return awsClientPromise;
}

function response(statusCode, payload) {
  return {
    statusCode,
    headers: {
      "content-type": "application/json; charset=utf-8"
    },
    body: JSON.stringify(payload)
  };
}

async function dynamo(target, body) {
  const client = await getAwsClient();
  const url = `https://dynamodb.${REGION}.amazonaws.com/`;

  const req = new Request(url, {
    method: "POST",
    headers: {
      "content-type": "application/x-amz-json-1.0",
      "x-amz-target": `DynamoDB_20120810.${target}`
    },
    body: JSON.stringify(body)
  });

  const signed = await client.sign(req, { aws: { service: "dynamodb", region: REGION } });
  const res = await fetch(signed);
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};

  if (!res.ok) {
    const msg = data.message || data.__type || `DynamoDB error on ${target}`;
    throw new Error(msg);
  }

  return data;
}

function toSections(value) {
  return String(value || "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
}

function sanitizeLead(lead) {
  const out = {
    id: String(lead?.id || `${Date.now()}-${Math.random().toString(16).slice(2)}`)
  };

  LEAD_FIELDS.forEach((field) => {
    out[field] = String(lead?.[field] || "");
  });

  return out;
}

function leadToDdbItem(section, lead) {
  const clean = sanitizeLead(lead);
  const item = {
    section: { S: section },
    lead_id: { S: clean.id }
  };

  LEAD_FIELDS.forEach((f) => {
    item[f] = { S: clean[f] };
  });

  return item;
}

function itemToLead(item) {
  const lead = { id: item.lead_id?.S || "" };
  LEAD_FIELDS.forEach((f) => {
    lead[f] = item[f]?.S || "";
  });
  return lead;
}

function normalizePhone(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  const digitsOnly = raw.replace(/\D/g, "");
  return digitsOnly || raw.toLowerCase();
}

async function login(email, password) {
  const data = await dynamo("GetItem", {
    TableName: USERS_TABLE,
    Key: { email: { S: email } }
  });

  const user = data.Item;
  if (!user || (user.password?.S || "") !== password) return null;

  return {
    email: user.email?.S || email,
    role: user.role?.S || "sales_rep",
    allowedSections: toSections(user.allowed_sections?.S),
    name: user.display_name?.S || ""
  };
}

async function listSalesProfiles() {
  const data = await dynamo("Scan", {
    TableName: USERS_TABLE,
    ProjectionExpression: "email, #r, display_name",
    ExpressionAttributeNames: { "#r": "role" }
  });

  const profiles = {};
  (data.Items || []).forEach((item) => {
    const role = item.role?.S || "";
    const email = String(item.email?.S || "").trim().toLowerCase();
    if (!email || role !== "sales_rep") return;
    profiles[email] = String(item.display_name?.S || "");
  });

  return profiles;
}

async function updateSalesProfile(email, name) {
  await dynamo("UpdateItem", {
    TableName: USERS_TABLE,
    Key: { email: { S: email } },
    UpdateExpression: "SET display_name = :name",
    ExpressionAttributeValues: {
      ":name": { S: name }
    }
  });
}

async function listLeads(section) {
  const data = await dynamo("Query", {
    TableName: LEADS_TABLE,
    KeyConditionExpression: "#s = :section",
    ExpressionAttributeNames: { "#s": "section" },
    ExpressionAttributeValues: { ":section": { S: section } }
  });

  return (data.Items || []).map(itemToLead);
}

async function upsertLead(section, lead) {
  await dynamo("PutItem", {
    TableName: LEADS_TABLE,
    Item: leadToDdbItem(section, lead)
  });
}

async function importLeads(section, leads) {
  const existingLeads = await listLeads(section);
  const seenPhones = new Set(
    existingLeads.map((lead) => normalizePhone(lead.customerNumber)).filter(Boolean)
  );

  let imported = 0;
  let skipped = 0;

  for (const lead of leads) {
    const phoneKey = normalizePhone(lead?.customerNumber);
    if (phoneKey && seenPhones.has(phoneKey)) {
      skipped += 1;
      continue;
    }
    await upsertLead(section, lead);
    imported += 1;
    if (phoneKey) seenPhones.add(phoneKey);
  }

  return { imported, skipped, total: leads.length };
}

async function deleteLead(section, leadId) {
  await dynamo("DeleteItem", {
    TableName: LEADS_TABLE,
    Key: {
      section: { S: section },
      lead_id: { S: leadId }
    }
  });
}

exports.handler = async (event) => {
  try {
    const method = event?.requestContext?.http?.method || event?.httpMethod || "GET";

    if (method === "OPTIONS") {
      return response(204, { ok: true });
    }

    if (method !== "POST") {
      return response(405, { ok: false, error: "Use POST" });
    }

    const payload = JSON.parse(typeof event.body === "string" ? event.body : JSON.stringify(event.body || {}));
    const action = String(payload.action || "");

    if (action === "login") {
      const email = String(payload.email || "").trim().toLowerCase();
      const password = String(payload.password || "");
      if (!email || !password) return response(400, { ok: false, error: "Email and password required" });

      const user = await login(email, password);
      if (!user) return response(401, { ok: false, error: "Invalid email or password" });
      return response(200, { ok: true, user });
    }

    if (action === "listLeads") {
      const section = String(payload.section || "").trim();
      if (!section) return response(400, { ok: false, error: "Section required" });
      const leads = await listLeads(section);
      return response(200, { ok: true, leads });
    }

    if (action === "listSalesProfiles") {
      const profiles = await listSalesProfiles();
      return response(200, { ok: true, profiles });
    }

    if (action === "updateSalesProfile") {
      const email = String(payload.email || "").trim().toLowerCase();
      const name = String(payload.name || "").trim();
      if (!email) return response(400, { ok: false, error: "Email required" });
      await updateSalesProfile(email, name);
      return response(200, { ok: true });
    }

    if (action === "upsertLead") {
      const section = String(payload.section || "").trim();
      const lead = payload.lead;
      if (!section || !lead) return response(400, { ok: false, error: "Section and lead required" });
      await upsertLead(section, lead);
      return response(200, { ok: true });
    }

    if (action === "importLeads") {
      const section = String(payload.section || "").trim();
      const leads = Array.isArray(payload.leads) ? payload.leads : [];
      if (!section) return response(400, { ok: false, error: "Section required" });
      const result = await importLeads(section, leads);
      return response(200, { ok: true, ...result });
    }

    if (action === "deleteLead") {
      const section = String(payload.section || "").trim();
      const leadId = String(payload.leadId || "").trim();
      if (!section || !leadId) return response(400, { ok: false, error: "Section and leadId required" });
      await deleteLead(section, leadId);
      return response(200, { ok: true });
    }

    return response(400, { ok: false, error: "Unknown action" });
  } catch (error) {
    return response(500, { ok: false, error: error?.message || "Server error" });
  }
};
