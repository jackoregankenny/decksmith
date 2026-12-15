import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  blank,
  configSchema,
  empty,
  palette,
  plan,
  validStep,
  type Config,
} from "./model";
import {
  createPageFromPreset,
  deckPresets,
  type DeckPreset,
  type PresetCategory,
} from "./presets";

const validCategories: readonly PresetCategory[] = [
  "editing",
  "coding",
  "streaming",
  "audio",
  "desk",
];

function loadRegisteredIcons(): Set<string> {
  const source = readFileSync(new URL("./icons.tsx", import.meta.url), "utf8");
  const match = source.match(
    /const icons:\s*Record<string,\s*LucideIcon>\s*=\s*\{([\s\S]*?)\};/,
  );
  assert.ok(match, "Expected icons registry in ui/icons.tsx");
  const names = match[1].match(/\b[A-Za-z0-9]+\b/g) ?? [];
  const registry = new Set(names);
  assert.ok(registry.size > 50, "Expected parsed icon registry to be populated");
  return registry;
}

test("all premade presets have unique IDs, valid metadata, and cover every category", () => {
  assert.ok(deckPresets.length >= 5, "Expected at least 5 starter presets");

  const ids = new Set<string>();
  const categories = new Set<PresetCategory>();

  for (const preset of deckPresets) {
    assert.match(
      preset.id,
      /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
      `Preset id "${preset.id}" must be lowercase kebab-case`,
    );
    assert.ok(!ids.has(preset.id), `Duplicate preset id "${preset.id}"`);
    ids.add(preset.id);

    const trimmedName = preset.name.trim();
    assert.ok(
      trimmedName.length >= 1 && trimmedName.length <= 24,
      `Preset "${preset.id}" name must be 1..24 characters`,
    );
    assert.ok(
      validCategories.includes(preset.category),
      `Preset "${preset.id}" has invalid category "${preset.category}"`,
    );
    categories.add(preset.category);

    assert.ok(
      preset.description.trim().length > 0,
      `Preset "${preset.id}" must have a description`,
    );
    assert.ok(
      preset.recommendedFor.length > 0 &&
        preset.recommendedFor.every((app) => app.trim().length > 0),
      `Preset "${preset.id}" must list at least one recommended app or workflow`,
    );

    assert.equal(
      preset.keys.length,
      15,
      `Preset "${preset.id}" must define exactly 15 keys`,
    );

    if (preset.dialSuggestions) {
      for (const suggestion of preset.dialSuggestions) {
        assert.ok(
          Number.isInteger(suggestion.dial) && suggestion.dial >= 1,
          `Preset "${preset.id}" dial suggestion must use a positive integer dial index`,
        );
        assert.ok(suggestion.label.trim().length > 0);
        assert.ok(suggestion.action.trim().length > 0);
      }
    }
  }

  for (const category of validCategories) {
    assert.ok(
      categories.has(category),
      `Expected at least one preset in category "${category}"`,
    );
  }
});

test("every preset key uses valid ui/icons.tsx icons, palette colors, and validated steps", () => {
  const registeredIcons = loadRegisteredIcons();

  for (const preset of deckPresets) {
    const page = createPageFromPreset(preset);
    const config: Config = {
      version: 1,
      active: page.id,
      pages: [page],
    };
    const parsed = configSchema.parse(JSON.parse(JSON.stringify(config)));
    assert.deepEqual(parsed, config);

    preset.keys.forEach((face, index) => {
      assert.ok(
        face.label.length <= 18,
        `Preset "${preset.id}" key ${index} label exceeds 18 chars`,
      );
      assert.ok(
        palette.includes(face.color),
        `Preset "${preset.id}" key ${index} uses non-palette color "${face.color}"`,
      );
      assert.ok(
        (empty(face) && face.icon === "None") || registeredIcons.has(face.icon),
        `Preset "${preset.id}" key ${index} icon "${face.icon}" is not registered in ui/icons.tsx`,
      );
      assert.equal(
        face.targetId,
        undefined,
        `Preset "${preset.id}" key ${index} must not contain a local targetId`,
      );
      assert.equal(
        face.artwork,
        undefined,
        `Preset "${preset.id}" key ${index} must not embed raw artwork`,
      );

      for (const step of face.steps) {
        assert.notEqual(
          step.kind,
          "local",
          `Preset "${preset.id}" key ${index} must not reference local machine paths`,
        );
        assert.notEqual(
          step.kind,
          "page",
          `Preset "${preset.id}" key ${index} must not depend on external page IDs`,
        );
        assert.ok(
          validStep(step, []),
          `Preset "${preset.id}" key ${index} has invalid step ${step.kind}:${step.value}`,
        );
      }

      if (face.steps.length > 0) {
        assert.ok(
          plan(face, { type: "key", index }, [page]).valid,
          `Preset "${preset.id}" key ${index} failed plan() validation`,
        );
      }
    });
  }
});

test("createPageFromPreset produces independent deep copies with unique page IDs", () => {
  const audioPreset = deckPresets.find((p) => p.id === "audio-media");
  assert.ok(audioPreset, "Expected audio-media preset");

  const first = createPageFromPreset(audioPreset);
  const second = createPageFromPreset(audioPreset);

  assert.notEqual(first.id, second.id);
  assert.equal(first.name, audioPreset.name);
  assert.equal(first.keys.length, 15);
  assert.equal(second.keys.length, 15);
  assert.deepEqual(first.keys, second.keys);

  // Mutate the first copy across labels, steps, and MIDI bindings.
  first.name = "Modified";
  first.keys[0].label = "Changed";
  first.keys[0].steps[0].value = "Stop";
  first.keys[0].steps.push({ kind: "wait", value: "200" });

  const midiIndex = first.keys.findIndex((k) => k.midi);
  assert.ok(midiIndex >= 0, "Expected at least one MIDI key in audio-media");
  first.keys[midiIndex].midi!.number = 99;

  // Source preset and second copy must remain completely untouched.
  assert.equal(audioPreset.name, "Audio & Media");
  assert.equal(audioPreset.keys[0].label, "Previous");
  assert.equal(audioPreset.keys[0].steps.length, 1);
  assert.equal(audioPreset.keys[0].steps[0].value, "Previous track");
  assert.notEqual(audioPreset.keys[midiIndex].midi!.number, 99);

  assert.equal(second.name, "Audio & Media");
  assert.equal(second.keys[0].label, "Previous");
  assert.equal(second.keys[0].steps.length, 1);
  assert.equal(second.keys[0].steps[0].value, "Previous track");
  assert.equal(
    second.keys[midiIndex].midi!.number,
    audioPreset.keys[midiIndex].midi!.number,
  );
});

test("createPageFromPreset pads to 15 keys and strips unsafe or invalid steps", () => {
  const unsafePreset: DeckPreset = {
    id: "custom-test",
    name: "  Custom Safe Test  ",
    category: "desk",
    description: "Synthetic preset for sanitization checks",
    recommendedFor: ["Testing"],
    keys: [
      {
        label: "Mixed",
        icon: "Terminal",
        color: palette[1],
        steps: [
          { kind: "hotkey", value: "Ctrl+S" },
          { kind: "app", value: "cmd.exe" },
          { kind: "url", value: "javascript:alert(1)" },
          { kind: "local", value: "0123456789abcdef0123456789abcdef" },
          { kind: "hotkey", value: "Ctrl+Ctrl+C" },
        ],
      },
      blank(),
    ],
  };

  const page = createPageFromPreset(unsafePreset);
  assert.equal(page.name, "Custom Safe Test");
  assert.equal(page.keys.length, 15);
  assert.deepEqual(page.keys[0].steps, [{ kind: "hotkey", value: "Ctrl+S" }]);

  const config: Config = {
    version: 1,
    active: page.id,
    pages: [page],
  };
  assert.deepEqual(configSchema.parse(config), config);
});
