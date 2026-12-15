import assert from 'node:assert/strict';
import { parseDsmlToolCalls } from './dsmlToolCalls';

const fullWidth = `<｜DSML｜tool_calls>
<｜DSML｜invoke name="reference_list_candidates">
<｜DSML｜parameter name="mention" string="true">他</｜DSML｜parameter>
<｜DSML｜parameter name="limit" string="false">3</｜DSML｜parameter>
</｜DSML｜invoke>
</｜DSML｜tool_calls>`;
const [fullWidthCall] = parseDsmlToolCalls(fullWidth);
assert.equal(fullWidthCall.function.name, 'reference_list_candidates');
assert.deepEqual(JSON.parse(fullWidthCall.function.arguments), { mention: '他', limit: 3 });

const ascii = `<|DSML|tool_calls>
<|DSML|invoke name="world_get_entity">
<|DSML|parameter name="entityId" string="true">package</|DSML|parameter>
<|DSML|parameter name="options" string="false">{"visibleOnly":true}</|DSML|parameter>
</|DSML|invoke>
</|DSML|tool_calls>`;
const [asciiCall] = parseDsmlToolCalls(ascii);
assert.deepEqual(JSON.parse(asciiCall.function.arguments), {
  entityId: 'package',
  options: { visibleOnly: true },
});

const missingWrapper = '<｜DSML｜invoke name="dialogue_get_recent_context"><｜DSML｜parameter name="limit" string="false">2</｜DSML｜parameter></｜DSML｜invoke>';
const [missingWrapperCall] = parseDsmlToolCalls(missingWrapper);
assert.equal(missingWrapperCall.function.name, 'dialogue_get_recent_context');
assert.deepEqual(JSON.parse(missingWrapperCall.function.arguments), { limit: 2 });

const observedProviderFormat = `<｜｜DSML｜｜ calls>
<｜｜DSML｜｜ invoke name="action_plan_dry_run">
<｜｜DSML｜｜ parameter name="brief" string="false">{"orderedActions":[]}</｜｜DSML｜｜ parameter>
</｜｜DSML｜｜ invoke>
</｜｜DSML｜｜ calls>`;
const [observedCall] = parseDsmlToolCalls(observedProviderFormat);
assert.equal(observedCall.function.name, 'action_plan_dry_run');
assert.deepEqual(JSON.parse(observedCall.function.arguments), {
  brief: { orderedActions: [] },
});

assert.deepEqual(parseDsmlToolCalls('{"status":"compiled"}'), []);
assert.throws(
  () => parseDsmlToolCalls('<|DSML|invoke name="x"><|DSML|parameter name="limit" string="false">not-json</|DSML|parameter></|DSML|invoke>'),
  /Invalid DSML parameter/,
);
