'use strict';
// js-yaml 5 loads with the bare YAML 1.2 core schema by default. js-yaml 4's
// default added timestamps, << merge keys, and the binary, omap, pairs and set
// tags on top of it, and pipelines and agent front matter written for Conn
// before the upgrade may lean on them, so they parse the way they always did.
const yaml = require('js-yaml');

const DEFAULT_SCHEMA = yaml.CORE_SCHEMA.withTags(
  yaml.timestampTag, yaml.mergeTag, yaml.binaryTag, yaml.omapTag, yaml.pairsTag, yaml.setTag,
);

const load = (text, opts) => yaml.load(text, { schema: DEFAULT_SCHEMA, ...opts });

module.exports = { ...yaml, load, DEFAULT_SCHEMA };
