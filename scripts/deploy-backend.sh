#!/usr/bin/env bash
# Builds and deploys the serverless backend (Cognito, API Gateway, Lambda, DynamoDB, KMS) with AWS SAM.
#
# Required:  RPC_URL                    Ethereum JSON-RPC URL (Sepolia provider or AMB Access node)
# Optional:  STACK (blockchain-voting)  AWS_REGION (ap-south-1)  CHAIN_ID (11155111)
#            CONTRACT_ADDRESS  FRONTEND_ORIGIN (*)  STEP_UP_MODE (optional)  VOTER_KEY_MODE (kms)
set -euo pipefail
cd "$(dirname "$0")/.."

: "${RPC_URL:?Set RPC_URL to your Ethereum RPC endpoint}"
STACK="${STACK:-blockchain-voting}"
REGION="${AWS_REGION:-ap-south-1}"

PARAMS=(
  "RpcUrl=${RPC_URL}"
  "ChainId=${CHAIN_ID:-11155111}"
  "FrontendOrigin=${FRONTEND_ORIGIN:-*}"
  "StepUpMode=${STEP_UP_MODE:-optional}"
  "VoterKeyMode=${VOTER_KEY_MODE:-kms}"
)
[ -n "${CONTRACT_ADDRESS:-}" ] && PARAMS+=("ContractAddress=${CONTRACT_ADDRESS}")
[ -n "${EXPLORER_TX_URL:-}" ] && PARAMS+=("ExplorerTxUrl=${EXPLORER_TX_URL}")

sam build --template-file infra/template.yaml
sam deploy \
  --stack-name "$STACK" \
  --region "$REGION" \
  --resolve-s3 \
  --capabilities CAPABILITY_IAM \
  --no-confirm-changeset \
  --no-fail-on-empty-changeset \
  --parameter-overrides "${PARAMS[@]}"

echo
aws cloudformation describe-stacks --stack-name "$STACK" --region "$REGION" \
  --query "Stacks[0].Outputs[].[OutputKey,OutputValue]" --output table
