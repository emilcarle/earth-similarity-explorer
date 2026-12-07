#!/bin/sh
# Build the search API's image, deploy the stack and wake the API once.
#
# Run from the project root with:
#     infrastructure/deploy.sh
# Docker Desktop must be running and the AWS CLI signed in with aws login. Options after
# the command go to sam deploy, so GitHub Actions adds --no-confirm-changeset.
set -e
cd "$(dirname "$0")"

STACK=earth-similarity-explorer
GITHUB_STACK=earth-similarity-explorer-github
REGION=eu-north-1

# Print one value from the outputs of a deployed stack
stack_output() {
    aws cloudformation describe-stacks --stack-name "$1" --region "$REGION" \
        --query "Stacks[0].Outputs[?OutputKey=='$2'].OutputValue" --output text
}

# Build the image without the provenance record that Docker adds by default and that
# Lambda refuses
BUILDX_NO_DEFAULT_ATTESTATIONS=1 sam build
# Push the image to the stack's repository and apply the changes after a confirmation.
# CloudFormation applies them with the role from the GitHub stack, so a deployment from
# here has the same rights as one from GitHub Actions. The addresses are looked up, so
# no account number is written in a file.
sam deploy --image-repository "$(stack_output "$STACK" ImageRepositoryUri)" \
    --role-arn "$(stack_output "$GITHUB_STACK" CloudFormationRoleArn)" "$@"
# The first start after a deployment is the slowest and may run past the function's
# timeout, so wake the API here, trying again until it answers
curl --fail --silent --show-error --retry 3 --retry-all-errors --max-time 30 \
    "https://$(stack_output "$STACK" DistributionDomainName)/api/health"
echo
