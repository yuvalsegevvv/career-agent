// Syntax-checks every Code node of one workflow JSON (no execution).
// usage: node tools/check-code-nodes.js < workflows/<file>.json
let d=''; process.stdin.on('data', c => d += c).on('end', () => { const w = JSON.parse(d);
for (const n of w.nodes.filter(n => n.type.endsWith('.code'))) { try { new Function('$', '$input', '$json', n.parameters.jsCode); console.log('OK', n.name) } catch (e) { console.log('SYNTAX', n.name, e.message) } } });
