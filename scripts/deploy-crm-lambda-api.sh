#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

FUNCTION_NAME="${FUNCTION_NAME:-smetech-crm-api}"
ROLE_NAME="${ROLE_NAME:-smetech-crm-lambda-role}"
RUNTIME="${RUNTIME:-nodejs18.x}"
REGION="${AWS_REGION:-$(aws configure get region)}"
USERS_TABLE="${USERS_TABLE:-smetech-crm-users}"
LEADS_TABLE="${LEADS_TABLE:-smetech-crm-leads}"

if [[ -z "${REGION}" ]]; then
  REGION="us-east-1"
fi

BUILD_DIR="${ROOT_DIR}/.lambda-build-crm"
ZIP_PATH="${ROOT_DIR}/crm-lambda-deploy.zip"

rm -rf "$BUILD_DIR"
mkdir -p "$BUILD_DIR"
cp "${ROOT_DIR}/lambda/crm-api-handler.js" "$BUILD_DIR/"
mkdir -p "$BUILD_DIR/node_modules"
cp -R "${ROOT_DIR}/../node_modules/aws4fetch" "$BUILD_DIR/node_modules/"

rm -f "$ZIP_PATH"
(cd "$BUILD_DIR" && zip -qr "$ZIP_PATH" .)

ASSUME_DOC='{
  "Version":"2012-10-17",
  "Statement":[
    {
      "Effect":"Allow",
      "Principal":{"Service":"lambda.amazonaws.com"},
      "Action":"sts:AssumeRole"
    }
  ]
}'

if ! aws iam get-role --role-name "$ROLE_NAME" >/dev/null 2>&1; then
  aws iam create-role \
    --role-name "$ROLE_NAME" \
    --assume-role-policy-document "$ASSUME_DOC" >/dev/null
fi

aws iam attach-role-policy \
  --role-name "$ROLE_NAME" \
  --policy-arn arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole >/dev/null

aws iam attach-role-policy \
  --role-name "$ROLE_NAME" \
  --policy-arn arn:aws:iam::aws:policy/AmazonDynamoDBFullAccess >/dev/null

ROLE_ARN="$(aws iam get-role --role-name "$ROLE_NAME" --query 'Role.Arn' --output text)"

if aws lambda get-function --function-name "$FUNCTION_NAME" --region "$REGION" >/dev/null 2>&1; then
  aws lambda update-function-code \
    --function-name "$FUNCTION_NAME" \
    --zip-file "fileb://${ZIP_PATH}" \
    --region "$REGION" >/dev/null

  aws lambda update-function-configuration \
    --function-name "$FUNCTION_NAME" \
    --handler crm-api-handler.handler \
    --runtime "$RUNTIME" \
    --timeout 30 \
    --memory-size 512 \
    --environment "Variables={USERS_TABLE=${USERS_TABLE},LEADS_TABLE=${LEADS_TABLE}}" \
    --region "$REGION" >/dev/null
else
  aws lambda create-function \
    --function-name "$FUNCTION_NAME" \
    --runtime "$RUNTIME" \
    --role "$ROLE_ARN" \
    --handler crm-api-handler.handler \
    --zip-file "fileb://${ZIP_PATH}" \
    --timeout 30 \
    --memory-size 512 \
    --environment "Variables={USERS_TABLE=${USERS_TABLE},LEADS_TABLE=${LEADS_TABLE}}" \
    --region "$REGION" >/dev/null
fi

if ! aws lambda get-function-url-config --function-name "$FUNCTION_NAME" --region "$REGION" >/dev/null 2>&1; then
  aws lambda create-function-url-config \
    --function-name "$FUNCTION_NAME" \
    --auth-type NONE \
    --cors 'AllowOrigins=["*"],AllowMethods=["POST"],AllowHeaders=["*"],MaxAge=86400' \
    --region "$REGION" >/dev/null
else
  aws lambda update-function-url-config \
    --function-name "$FUNCTION_NAME" \
    --auth-type NONE \
    --cors 'AllowOrigins=["*"],AllowMethods=["POST"],AllowHeaders=["*"],MaxAge=86400' \
    --region "$REGION" >/dev/null
fi

POLICY_JSON="$(aws lambda get-policy --function-name "$FUNCTION_NAME" --region "$REGION" 2>/dev/null || true)"
if [[ "$POLICY_JSON" != *"FunctionUrlAllowPublicAccess"* ]]; then
  aws lambda add-permission \
    --function-name "$FUNCTION_NAME" \
    --statement-id FunctionUrlAllowPublicAccess \
    --action lambda:InvokeFunctionUrl \
    --principal "*" \
    --function-url-auth-type NONE \
    --region "$REGION" >/dev/null || true
fi

if [[ "$POLICY_JSON" != *"FunctionUrlAllowInvokeFunction"* ]]; then
  aws lambda add-permission \
    --function-name "$FUNCTION_NAME" \
    --statement-id FunctionUrlAllowInvokeFunction \
    --action lambda:InvokeFunction \
    --principal "*" \
    --invoked-via-function-url \
    --region "$REGION" >/dev/null || true
fi

FUNCTION_URL="$(aws lambda get-function-url-config --function-name "$FUNCTION_NAME" --region "$REGION" --query 'FunctionUrl' --output text)"

echo "CRM Lambda API deployed"
echo "Function URL: ${FUNCTION_URL}"
