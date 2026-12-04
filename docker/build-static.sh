#!/bin/sh
set -eu
export BUILD_PROFILE=self-hosted

npm run build
for dataset in residences residences-position parcels parcels-position; do
    npm run "build:$dataset"
    source="dist-$dataset"
    mv "$source/v1/$dataset.json" "$source/v1/$dataset" dist/v1/
    mv "$source/v1/metadata.json" "dist/v1/$dataset/metadata.json"
    mv "$source/apis/$dataset" dist/apis/
    rm -rf "$source"
done

chmod -R a+rX dist
