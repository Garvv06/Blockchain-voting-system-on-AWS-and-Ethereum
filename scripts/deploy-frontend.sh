#!/usr/bin/env bash
# Builds the mobile web app with the stack's Cognito/API settings and publishes it to
# AWS Amplify Hosting (manual-deploy app, no Git connection needed).
# Re-run any time to publish a new version.
#
# Optional: STACK (blockchain-voting)  AWS_REGION (ap-south-1)  AMPLIFY_APP_NAME  NETWORK_NAME  EXPLORER_TX_URL
set -euo pipefail
cd "$(dirname "$0")/.."

STACK="${STACK:-blockchain-voting}"
REGION="${AWS_REGION:-ap-south-1}"
APP_NAME="${AMPLIFY_APP_NAME:-blockchain-voting}"
BRANCH=main

out() {
  aws cloudformation describe-stacks --stack-name "$STACK" --region "$REGION" \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text
}

export API_URL="$(out ApiUrl)"
export USER_POOL_ID="$(out UserPoolId)"
export USER_POOL_CLIENT_ID="$(out UserPoolClientId)"
export COGNITO_REGION="$REGION"

echo "Building frontend for $API_URL"
(cd frontend && npm ci && node scripts/write-config.mjs && npm run build)
rm -f frontend-dist.zip
(cd frontend/dist && zip -qr ../../frontend-dist.zip .)

APP_ID="$(aws amplify list-apps --region "$REGION" --query "apps[?name=='$APP_NAME'].appId | [0]" --output text)"
if [ -z "$APP_ID" ] || [ "$APP_ID" = "None" ]; then
  APP_ID="$(aws amplify create-app --name "$APP_NAME" --region "$REGION" --query app.appId --output text)"
  aws amplify create-branch --app-id "$APP_ID" --branch-name "$BRANCH" --region "$REGION" >/dev/null
  echo "Created Amplify app $APP_ID"
fi

read -r JOB_ID UPLOAD_URL < <(aws amplify create-deployment --app-id "$APP_ID" --branch-name "$BRANCH" \
  --region "$REGION" --query "[jobId,zipUploadUrl]" --output text)
curl --fail --silent --show-error -X PUT -H "Content-Type: application/zip" --upload-file frontend-dist.zip "$UPLOAD_URL"
aws amplify start-deployment --app-id "$APP_ID" --branch-name "$BRANCH" --job-id "$JOB_ID" --region "$REGION" >/dev/null

URL="https://${BRANCH}.${APP_ID}.amplifyapp.com"
echo
echo "Deployment started: $URL  (ready in about a minute)"
echo
echo "Next: lock CORS + biometric origin to this URL:"
echo "  FRONTEND_ORIGIN=$URL CONTRACT_ADDRESS=<address> RPC_URL=<rpc> ./scripts/deploy-backend.sh"
