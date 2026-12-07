#!/bin/sh
# Build the search API's image, deploy the stack and wake the API once.
#
# Run from the project root with:
#     infrastructure/deploy.sh
# Docker Desktop must be running and the AWS CLI signed in with aws login.
set -e
cd "$(dirname "$0")"

STACK=earth-similarity-explorer
REGION=eu-north-1

# Print one value from the outputs of the deployed stack
stack_output() {
    aws cloudformation describe-stacks --stack-name "$STACK" --region "$REGION" \
        --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text
}

# Build the image without the provenance record that Docker adds by default and that
# Lambda refuses
BUILDX_NO_DEFAULT_ATTESTATIONS=1 sam build
# Push the image to the stack's repository and apply the changes after a confirmation.
# The repository's address is looked up, so no account number is written in a file.
sam deploy --image-repository "$(stack_output ImageRepositoryUri)"
# The first start after a deployment is the slowest and may run past the function's
# timeout, so wake the API here, trying again until it answers
curl --fail --silent --show-error --retry 3 --retry-all-errors --max-time 30 \
    "https://$(stack_output DistributionDomainName)/api/health"
echo
