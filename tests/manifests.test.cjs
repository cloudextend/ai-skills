const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const repoRoot = path.resolve(__dirname, '..');
const SEMVER_RE = /^\d+\.\d+\.\d+$/;
const MIN_PLUGIN_VERSIONS = {
  'extendinsights-netsuite': '1.0.4',
};

function compareSemver(left, right) {
  assert.match(left, SEMVER_RE, `Invalid semver: ${left}`);
  assert.match(right, SEMVER_RE, `Invalid semver: ${right}`);
  const a = left.split('.').map(Number);
  const b = right.split('.').map(Number);
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

test('plugin and marketplace manifests are valid JSON, omit displayName, match plugins/, and resolve skills', () => {
  const marketplacePath = path.join(repoRoot, '.claude-plugin', 'marketplace.json');
  const marketplace = JSON.parse(fs.readFileSync(marketplacePath, 'utf8'));

  assert.equal(typeof marketplace.name, 'string', 'marketplace.name must be a string');
  assert.ok(marketplace.name.length > 0, 'marketplace.name must be non-empty');
  assert.equal(typeof marketplace.owner?.name, 'string', 'marketplace.owner.name must be a string');
  assert.ok(marketplace.owner.name.length > 0, 'marketplace.owner.name must be non-empty');
  assert.equal('displayName' in marketplace, false, 'marketplace.json must not declare displayName');
  assert.ok(Array.isArray(marketplace.plugins) && marketplace.plugins.length > 0, 'marketplace.plugins must be non-empty');

  const seenNames = new Set();
  const registeredDirs = new Set();

  for (const entry of marketplace.plugins) {
    assert.equal(typeof entry.name, 'string', 'marketplace plugin entry must declare string name');
    assert.ok(entry.name.length > 0, 'marketplace plugin entry name must be non-empty');
    assert.equal(seenNames.has(entry.name), false, `duplicate plugin name in marketplace.json: ${entry.name}`);
    seenNames.add(entry.name);

    assert.equal(typeof entry.source, 'string', `plugin ${entry.name} must declare string source`);
    assert.equal(path.isAbsolute(entry.source), false, `plugin ${entry.name} source must be relative`);
    assert.equal('displayName' in entry, false, `marketplace entry ${entry.name} must not declare displayName`);

    const pluginDir = path.resolve(repoRoot, entry.source);
    const relDir = path.relative(repoRoot, pluginDir);
    assert.ok(
      relDir !== '' && !relDir.startsWith('..') && !path.isAbsolute(relDir),
      `plugin ${entry.name} source must stay inside repository root`,
    );
    registeredDirs.add(pluginDir);

    const pluginJsonPath = path.join(pluginDir, '.claude-plugin', 'plugin.json');
    assert.ok(fs.existsSync(pluginJsonPath), `missing plugin manifest: ${pluginJsonPath}`);

    const manifest = JSON.parse(fs.readFileSync(pluginJsonPath, 'utf8'));
    assert.equal(manifest.name, entry.name, 'plugin.json name must match marketplace.json');
    assert.equal('displayName' in manifest, false, `plugin.json for ${entry.name} must not declare displayName`);
    assert.equal(typeof manifest.version, 'string', `plugin.json for ${entry.name} must declare string version`);
    assert.match(manifest.version, SEMVER_RE, `plugin.json version for ${entry.name} must be semver`);
    if (Object.hasOwn(MIN_PLUGIN_VERSIONS, entry.name)) {
      const minVersion = MIN_PLUGIN_VERSIONS[entry.name];
      assert.ok(
        compareSemver(manifest.version, minVersion) >= 0,
        `${entry.name} version must be >= ${minVersion}, got ${manifest.version}`,
      );
    }
    assert.equal(typeof manifest.description, 'string', `plugin.json for ${entry.name} must declare string description`);
    assert.ok(manifest.description.length > 0, `plugin.json description for ${entry.name} must be non-empty`);

    const skillsDir = path.join(pluginDir, 'skills');
    assert.ok(fs.existsSync(skillsDir), `missing skills/ directory for ${entry.name}`);
    const skillDirs = fs
      .readdirSync(skillsDir, { withFileTypes: true })
      .filter((d) => d.isDirectory());
    assert.ok(skillDirs.length > 0, `plugin ${entry.name} must contain at least one skill directory`);

    for (const dir of skillDirs) {
      const skillMdPath = path.join(skillsDir, dir.name, 'SKILL.md');
      assert.ok(fs.existsSync(skillMdPath), `missing SKILL.md for skill ${dir.name} in ${entry.name}`);

      const skillText = fs.readFileSync(skillMdPath, 'utf8');
      const fmMatch = skillText.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
      assert.ok(fmMatch, `missing YAML frontmatter in ${skillMdPath}`);
      const frontmatter = fmMatch[1];

      const nameMatch = frontmatter.match(/^name:[ \t]*(.+?)[ \t]*$/m);
      assert.ok(nameMatch, `missing frontmatter name in ${skillMdPath}`);
      const declaredName = nameMatch[1].replace(/^['"]|['"]$/g, '');
      assert.equal(declaredName, dir.name, `frontmatter name must match skill directory in ${skillMdPath}`);

      const descMatch = frontmatter.match(
        /^description:[ \t]*(?:[>|][+-]?[ \t]*\r?\n((?:[ \t]+\S.*\r?\n?)+)|(?![>|][+-]?[ \t]*$)(\S.*))$/m,
      );
      assert.ok(descMatch, `missing non-empty frontmatter description in ${skillMdPath}`);
      const rawDesc = (descMatch[1] ?? descMatch[2]).trim().replace(/^['"]|['"]$/g, '').trim();
      assert.ok(rawDesc.length > 0, `frontmatter description must be non-empty in ${skillMdPath}`);
    }
  }

  for (const pluginName of Object.keys(MIN_PLUGIN_VERSIONS)) {
    assert.ok(seenNames.has(pluginName), `expected plugin ${pluginName} in marketplace.json`);
  }

  const pluginsRoot = path.join(repoRoot, 'plugins');
  const actualPluginDirs = fs
    .readdirSync(pluginsRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => path.resolve(pluginsRoot, d.name));

  for (const actualDir of actualPluginDirs) {
    assert.ok(
      registeredDirs.has(actualDir),
      `unregistered plugin directory under plugins/: ${path.basename(actualDir)}`,
    );
  }
});
