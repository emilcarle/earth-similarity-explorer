#!/bin/sh
# Restore the search API and its distribution after the kill switch stopped them.
#
# Run from the project root with:
#     infrastructure/restore.sh
# The AWS CLI must be signed in with aws login.
set -e

STACK=earth-similarity-explorer
REGION=eu-north-1
# The search API's concurrency cap, as set in template.yaml
API_CONCURRENCY=5

# Print the name or ID that AWS gave one resource of the stack
stack_resource() {
    aws cloudformation describe-stack-resource --stack-name "$STACK" --region "$REGION" \
        --logical-resource-id "$1" --query StackResourceDetail.PhysicalResourceId --output text
}
API_FUNCTION=$(stack_resource ApiFunction)
DISTRIBUTION=$(stack_resource Distribution)
ALARM=$(stack_resource ApiInvocationsAlarm)

# Let copies of the search API run again
aws lambda put-function-concurrency --function-name "$API_FUNCTION" --region "$REGION" \
    --reserved-concurrent-executions "$API_CONCURRENCY" > /dev/null
echo "Search API allowed to run again"

# Enable the distribution. CloudFront only takes a whole configuration, together with the
# ETag of the configuration it replaces.
CONFIG=$(mktemp)
aws cloudfront get-distribution-config --id "$DISTRIBUTION" > "$CONFIG"
ETAG=$(python3 -c 'import json, sys; print(json.load(open(sys.argv[1]))["ETag"])' "$CONFIG")
python3 -c '
import json, sys
config = json.load(open(sys.argv[1]))["DistributionConfig"]
config["Enabled"] = True
json.dump(config, open(sys.argv[1], "w"))
' "$CONFIG"
aws cloudfront update-distribution --id "$DISTRIBUTION" --if-match "$ETAG" \
    --distribution-config "file://$CONFIG" > /dev/null
rm "$CONFIG"

# Set the alarm back to OK. An alarm acts only when it changes to ALARM, so without this
# it would stay silent if the traffic that tripped it goes on.
aws cloudwatch set-alarm-state --alarm-name "$ALARM" --region "$REGION" \
    --state-value OK --state-reason "Restored by hand"

# Wait until every edge location serves the distribution again, then wake the API
echo "Waiting until the distribution is deployed (a few minutes)"
aws cloudfront wait distribution-deployed --id "$DISTRIBUTION"
DOMAIN=$(aws cloudfront get-distribution --id "$DISTRIBUTION" --query Distribution.DomainName --output text)
curl --fail --silent --show-error --retry 3 --retry-all-errors --max-time 30 \
    "https://$DOMAIN/api/health"
echo
