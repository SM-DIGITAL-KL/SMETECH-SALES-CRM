import { AwsClient } from "aws4fetch";

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "POST,OPTIONS",
      "access-control-allow-headers": "content-type"
    }
  });

const bad = (msg, status = 400) => json({ ok: false, error: msg }, status);

function requireEnv(env, key) {
  const val = env[key];
  if (!val) throw new Error(`Missing env: ${key}`);
  return val;
}

function getConfig(env) {
  return {
    region: env.AWS_REGION || "us-east-1",
    usersTable: env.DDB_USERS_TABLE || "smetech-crm-users",
    leadsTable: env.DDB_LEADS_TABLE || "smetech-crm-leads"
  };
}

function awsClient(env) {
  return new AwsClient({
    accessKeyId: requireEnv(env, "AWS_ACCESS_KEY_ID"),
    secretAccessKey: requireEnv(env, "AWS_SECRET_ACCESS_KEY"),
    sessionToken: env.AWS_SESSION_TOKEN
  });
}

async function dynamo(env, target, body) {
  const { region } = getConfig(env);
  const client = awsClient(env);
  const url = `https://dynamodb.${region}.amazonaws.com/`;

  const req = new Request(url, {
    method: "POST",
    headers: {
      "content-type": "application/x-amz-json-1.0",
      "x-amz-target": `DynamoDB_20120810.${target}`
    },
    body: JSON.stringify(body)
  });

  const signed = await client.sign(req, { aws: { service: "dynamodb", region } });
  const res = await fetch(signed);
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};

  if (!res.ok) {
    const msg = data.message || data.__type || `DynamoDB error on ${target}`;
    throw new Error(msg);
  }
  return data;
}

const LEAD_FIELDS = [
  "date",
  "customerName",
  "zone",
  "customerNumber",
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

function csvToArray(csv) {
  return String(csv || "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
}

function leadToItem(section, lead) {
  const item = {
    section: { S: section },
    lead_id: { S: String(lead.id || crypto.randomUUID()) }
  };

  LEAD_FIELDS.forEach((f) => {
    item[f] = { S: String(lead[f] || "") };
  });

  return item;
}

function itemToLead(item) {
  const lead = {
    id: item.lead_id?.S || ""
  };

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

async function login(env, email, password) {
  const { usersTable } = getConfig(env);
  const data = await dynamo(env, "GetItem", {
    TableName: usersTable,
    Key: { email: { S: email } }
  });

  const user = data.Item;
  if (!user) return null;
  if ((user.password?.S || "") !== password) return null;

  return {
    email: user.email?.S || email,
    role: user.role?.S || "sales_rep",
    allowedSections: csvToArray(user.allowed_sections?.S),
    name: user.display_name?.S || ""
  };
}

async function listSalesProfiles(env) {
  const { usersTable } = getConfig(env);
  const data = await dynamo(env, "Scan", {
    TableName: usersTable,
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

async function updateSalesProfile(env, email, name) {
  const { usersTable } = getConfig(env);
  await dynamo(env, "UpdateItem", {
    TableName: usersTable,
    Key: { email: { S: email } },
    UpdateExpression: "SET display_name = :name",
    ExpressionAttributeValues: {
      ":name": { S: name }
    }
  });
}

async function listLeads(env, section) {
  const { leadsTable } = getConfig(env);
  const data = await dynamo(env, "Query", {
    TableName: leadsTable,
    KeyConditionExpression: "#s = :section",
    ExpressionAttributeNames: { "#s": "section" },
    ExpressionAttributeValues: { ":section": { S: section } }
  });

  return (data.Items || []).map(itemToLead);
}

async function upsertLead(env, section, lead) {
  const { leadsTable } = getConfig(env);
  await dynamo(env, "PutItem", {
    TableName: leadsTable,
    Item: leadToItem(section, lead)
  });
}

async function importLeads(env, section, leads) {
  const existingLeads = await listLeads(env, section);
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
    await upsertLead(env, section, lead);
    imported += 1;
    if (phoneKey) seenPhones.add(phoneKey);
  }

  return { imported, skipped, total: leads.length };
}

async function deleteLead(env, section, leadId) {
  const { leadsTable } = getConfig(env);
  await dynamo(env, "DeleteItem", {
    TableName: leadsTable,
    Key: {
      section: { S: section },
      lead_id: { S: leadId }
    }
  });
}

export async function onRequest(context) {
  const { request, env } = context;

  if (request.method === "OPTIONS") return json({ ok: true });
  if (request.method !== "POST") return bad("Use POST", 405);

  let body;
  try {
    body = await request.json();
  } catch {
    return bad("Invalid JSON body");
  }

  try {
    const action = body.action;

    if (action === "login") {
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      if (!email || !password) return bad("Email and password required");
      const user = await login(env, email, password);
      if (!user) return json({ ok: false, error: "Invalid email or password" }, 401);
      return json({ ok: true, user });
    }

    if (action === "listLeads") {
      const section = String(body.section || "").trim();
      if (!section) return bad("Section required");
      const leads = await listLeads(env, section);
      return json({ ok: true, leads });
    }

    if (action === "listSalesProfiles") {
      const profiles = await listSalesProfiles(env);
      return json({ ok: true, profiles });
    }

    if (action === "updateSalesProfile") {
      const email = String(body.email || "").trim().toLowerCase();
      const name = String(body.name || "").trim();
      if (!email) return bad("Email required");
      await updateSalesProfile(env, email, name);
      return json({ ok: true });
    }

    if (action === "upsertLead") {
      const section = String(body.section || "").trim();
      const lead = body.lead || null;
      if (!section || !lead) return bad("Section and lead required");
      await upsertLead(env, section, lead);
      return json({ ok: true });
    }

    if (action === "importLeads") {
      const section = String(body.section || "").trim();
      const leads = Array.isArray(body.leads) ? body.leads : [];
      if (!section) return bad("Section required");
      const result = await importLeads(env, section, leads);
      return json({ ok: true, ...result });
    }

    if (action === "deleteLead") {
      const section = String(body.section || "").trim();
      const leadId = String(body.leadId || "").trim();
      if (!section || !leadId) return bad("Section and leadId required");
      await deleteLead(env, section, leadId);
      return json({ ok: true });
    }

    return bad("Unknown action");
  } catch (err) {
    return json({ ok: false, error: err.message || "Server error" }, 500);
  }
}
