#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

REGION="${AWS_REGION:-$(aws configure get region)}"
if [[ -z "${REGION}" ]]; then
  REGION="ap-south-1"
fi

USERS_TABLE="${USERS_TABLE:-smetech-crm-users}"
LEADS_TABLE="${LEADS_TABLE:-smetech-crm-leads}"

echo "Using region: ${REGION}"
echo "Users table: ${USERS_TABLE}"
echo "Leads table: ${LEADS_TABLE}"

create_users_table() {
  if aws dynamodb describe-table --table-name "$USERS_TABLE" --region "$REGION" >/dev/null 2>&1; then
    echo "Users table exists"
    return
  fi

  echo "Creating users table..."
  aws dynamodb create-table \
    --table-name "$USERS_TABLE" \
    --attribute-definitions AttributeName=email,AttributeType=S \
    --key-schema AttributeName=email,KeyType=HASH \
    --billing-mode PAY_PER_REQUEST \
    --region "$REGION" >/dev/null

  aws dynamodb wait table-exists --table-name "$USERS_TABLE" --region "$REGION"
}

create_leads_table() {
  if aws dynamodb describe-table --table-name "$LEADS_TABLE" --region "$REGION" >/dev/null 2>&1; then
    echo "Leads table exists"
    return
  fi

  echo "Creating leads table..."
  aws dynamodb create-table \
    --table-name "$LEADS_TABLE" \
    --attribute-definitions AttributeName=section,AttributeType=S AttributeName=lead_id,AttributeType=S \
    --key-schema AttributeName=section,KeyType=HASH AttributeName=lead_id,KeyType=RANGE \
    --billing-mode PAY_PER_REQUEST \
    --region "$REGION" >/dev/null

  aws dynamodb wait table-exists --table-name "$LEADS_TABLE" --region "$REGION"
}

put_user() {
  local email="$1"
  local password="$2"
  local role="$3"
  local allowed_csv="$4"

  aws dynamodb put-item \
    --table-name "$USERS_TABLE" \
    --region "$REGION" \
    --item "{\"email\":{\"S\":\"${email}\"},\"password\":{\"S\":\"${password}\"},\"role\":{\"S\":\"${role}\"},\"allowed_sections\":{\"S\":\"${allowed_csv}\"},\"active\":{\"BOOL\":true}}" >/dev/null
}

delete_user() {
  local email="$1"
  aws dynamodb delete-item \
    --table-name "$USERS_TABLE" \
    --region "$REGION" \
    --key "{\"email\":{\"S\":\"${email}\"}}" >/dev/null
}

put_lead() {
  local section="$1"
  local lead_id="$2"
  local date="$3"
  local customerName="$4"
  local zone="$5"
  local customerNumber="$6"
  local callStatus="$7"
  local leadStatus="$8"
  local service="$9"
  local notes="${10}"
  local proposalStatus="${11}"
  local nextFollowUpDate="${12}"
  local followupStatus="${13}"
  local followUpNote="${14}"

  aws dynamodb put-item \
    --table-name "$LEADS_TABLE" \
    --region "$REGION" \
    --item "{\"section\":{\"S\":\"${section}\"},\"lead_id\":{\"S\":\"${lead_id}\"},\"date\":{\"S\":\"${date}\"},\"customerName\":{\"S\":\"${customerName}\"},\"zone\":{\"S\":\"${zone}\"},\"customerNumber\":{\"S\":\"${customerNumber}\"},\"callStatus\":{\"S\":\"${callStatus}\"},\"leadStatus\":{\"S\":\"${leadStatus}\"},\"service\":{\"S\":\"${service}\"},\"notes\":{\"S\":\"${notes}\"},\"proposalStatus\":{\"S\":\"${proposalStatus}\"},\"nextFollowUpDate\":{\"S\":\"${nextFollowUpDate}\"},\"followupStatus\":{\"S\":\"${followupStatus}\"},\"followUpNote\":{\"S\":\"${followUpNote}\"}}" >/dev/null
}

create_users_table
create_leads_table

echo "Seeding users..."
put_user "admin@smetechcrm.com" "Admin@123" "admin" "scrapmate-zone,smetech-marketing,scrapmate-marketplace"
delete_user "zone.rep@smetechcrm.com"
delete_user "marketing.rep@smetechcrm.com"
delete_user "marketplace.rep@smetechcrm.com"
put_user "sales1@smetechcrm.com" "Q7m!2xR9#Lp4" "sales_rep" "scrapmate-zone,smetech-marketing,scrapmate-marketplace"
put_user "sales2@smetechcrm.com" "Z8@k3Nf!6tY1" "sales_rep" "scrapmate-zone,smetech-marketing,scrapmate-marketplace"
put_user "sales3@smetechcrm.com" "pR5#vL2@cT9m" "sales_rep" "scrapmate-zone,smetech-marketing,scrapmate-marketplace"
put_user "sales4@smetechcrm.com" "M4#qW8@eR1zP" "sales_rep" "scrapmate-zone,smetech-marketing,scrapmate-marketplace"
put_user "sales5@smetechcrm.com" "tN7@bH3#kL5x" "sales_rep" "scrapmate-zone,smetech-marketing,scrapmate-marketplace"
put_user "sales6@smetechcrm.com" "Y2#pD9@sF6vQ" "sales_rep" "scrapmate-zone,smetech-marketing,scrapmate-marketplace"
put_user "sales7@smetechcrm.com" "cJ8@mK4#rT1n" "sales_rep" "scrapmate-zone,smetech-marketing,scrapmate-marketplace"
put_user "sales8@smetechcrm.com" "V6#xZ2@qL9pA" "sales_rep" "scrapmate-zone,smetech-marketing,scrapmate-marketplace"
put_user "sales9@smetechcrm.com" "hP3@wE7#uI5o" "sales_rep" "scrapmate-zone,smetech-marketing,scrapmate-marketplace"
put_user "sales10@smetechcrm.com" "B9#nM1@tR4yK" "sales_rep" "scrapmate-zone,smetech-marketing,scrapmate-marketplace"

echo "Seeding leads..."
put_lead "scrapmate-zone" "lead-001" "2026-03-17" "Abhishek Sinha" "16, 17 and 18" "76040 87754" "Not answering" "BUSY / CALL LATER" "Scrapmate - Franchise" "Initial outreach" "" "" "No answer" "Not answering"
put_lead "scrapmate-zone" "lead-002" "2026-03-17" "Chetan Khawdiya" "Mumbai" "90229 02879" "CONNECTED" "FOLLOWUP REQUIRED" "Scrapmate - Franchise" "Interested after proposal" "PROPOSAL SENT" "2026-03-26" "DECISION PENDING" "Proposal sent"
put_lead "smetech-marketing" "lead-003" "2026-03-18" "Nazim Delhi" "Delhi" "98189 52440" "Not interested" "REJECTED" "SME Tech - Marketing" "Not interested now" "PROPOSAL REJECTED" "" "REJECTED" "Will not proceed"
put_lead "smetech-marketing" "lead-004" "2026-03-18" "Sai Kumar" "AP" "80960 48267" "CONNECTED" "CONVERTED" "SME Tech - SEO" "Closed after second call" "PROPOSAL SENT" "2026-04-08" "Connected" "Onboarded"
put_lead "scrapmate-marketplace" "lead-005" "2026-03-18" "Darun Karthik" "Tirupur" "73053 69768" "Not answering" "BUSY / CALL LATER" "Scrapmate - Marketplace" "Call again evening" "PROPOSAL PENDING" "2026-04-02" "No response" "Left message"
put_lead "scrapmate-marketplace" "lead-006" "2026-03-18" "Javeed" "Bangalore" "96111 80778" "CONNECTED" "POSITIVE RESPONSE" "Scrapmate - Marketplace" "Needs final pricing" "PROPOSAL SENT,NO RESPONSE" "2026-04-05" "DECISION PENDING" "Follow up in evening"

echo "Done. DynamoDB users and leads seeded successfully."
