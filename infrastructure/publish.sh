#!/bin/sh
# Upload an area's release to the folder in the release bucket that the area's pin names.
#
# Run from the project root with:
#     infrastructure/publish.sh <area id>
# The AWS CLI must be signed in with aws login. Pin a new release name in
# shared_settings.json and commit it first. The release goes live when the pull request
# with that commit is merged.
set -e

AREA=$1
STACK=earth-similarity-explorer
REGION=eu-north-1

# Print one value from the outputs of the deployed stack
stack_output() {
    aws cloudformation describe-stacks --stack-name "$STACK" --region "$REGION" \
        --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text
}

# The release name that the area's pin gives, such as v2024.1
RELEASE=$(jq --raw-output --arg area "$AREA" '.PINNED_RELEASES[$area]' \
    src/earth_similarity_explorer/shared_settings.json)
if [ "$RELEASE" = null ]; then
    echo "No release of $AREA is pinned in shared_settings.json"
    exit 1
fi

# Publish only committed code with the outputs that dvc.lock records for it, so the
# commit that moves the pin also records how every file of the release was built
if [ -n "$(git status --porcelain)" ]; then
    echo "The git tree has uncommitted changes"
    exit 1
fi
if ! uv run dvc status --quiet; then
    echo "dvc status shows changes, so run dvc repro and commit dvc.lock first"
    exit 1
fi

# A published release never changes, so a pin that names an existing folder is refused
DESTINATION="s3://$(stack_output ReleaseBucketName)/areas/$AREA/$RELEASE/"
if aws s3 ls "$DESTINATION" --region "$REGION" > /dev/null; then
    echo "$DESTINATION exists already, so pin a new release name"
    exit 1
fi

# Upload every file of the release. The files never change, so CloudFront and browsers
# may keep them for a year.
echo "Uploading $(du -sh "data/release/$AREA" | cut -f 1) to $DESTINATION"
aws s3 cp "data/release/$AREA/" "$DESTINATION" --recursive --only-show-errors \
    --cache-control "public, max-age=31536000, immutable" --region "$REGION"

echo "Done. Merge the pull request that pins $RELEASE. Once"
echo "    https://$(stack_output DistributionDomainName)/api/health"
echo "names $RELEASE, delete the area's other releases with"
echo "    aws s3 rm ${DESTINATION%"$RELEASE/"} --recursive --exclude \"$RELEASE/*\""
