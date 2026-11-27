const ANSI_REGEX = 
// eslint-disable-next-line no-control-regex
/[\u001b\u009b][[()#;?]*(?:[0-9]{1,4}(?:;[0-9]{0,4})*)?[0-9A-ORZcf-nqry=><]/g;
export function stripAnsi(input) {
    return input.replace(ANSI_REGEX, '');
}
function findBalancedJsonObject(text) {
    let start = -1;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (inString) {
            if (escaped) {
                escaped = false;
            }
            else if (ch === '\\') {
                escaped = true;
            }
            else if (ch === '"') {
                inString = false;
            }
            continue;
        }
        if (ch === '"') {
            inString = true;
        }
        else if (ch === '{') {
            if (depth === 0)
                start = i;
            depth++;
        }
        else if (ch === '}') {
            if (depth > 0) {
                depth--;
                if (depth === 0 && start !== -1) {
                    return text.slice(start, i + 1);
                }
            }
        }
    }
    return null;
}
function repairCommonJsonQuirks(raw) {
    // 1. Escape literal newlines/tabs inside double-quoted JSON string values
    let out = '';
    let inString = false;
    let escaped = false;
    for (let i = 0; i < raw.length; i++) {
        const ch = raw[i];
        if (inString) {
            if (escaped) {
                out += ch;
                escaped = false;
            }
            else if (ch === '\\') {
                out += ch;
                escaped = true;
            }
            else if (ch === '"') {
                out += ch;
                inString = false;
            }
            else if (ch === '\n') {
                out += '\\n';
            }
            else if (ch === '\r') {
                out += '\\r';
            }
            else if (ch === '\t') {
                out += '\\t';
            }
            else {
                out += ch;
            }
        }
        else {
            if (ch === '"') {
                inString = true;
            }
            out += ch;
        }
    }
    // 2. Remove trailing commas before } or ]
    out = out.replace(/,\s*([}\]])/g, '$1');
    return out;
}
export function extractJsonObject(rawText) {
    const cleaned = stripAnsi(rawText).trim();
    // Try direct parse first
    try {
        return JSON.parse(cleaned);
    }
    catch {
        // continue
    }
    // Try markdown ```json ... ``` fenced block
    const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenceMatch?.[1]) {
        const inner = fenceMatch[1].trim();
        try {
            return JSON.parse(inner);
        }
        catch {
            try {
                return JSON.parse(repairCommonJsonQuirks(inner));
            }
            catch {
                // continue
            }
        }
    }
    // Find balanced {...} object in the response
    const balanced = findBalancedJsonObject(cleaned);
    if (balanced) {
        try {
            return JSON.parse(balanced);
        }
        catch {
            return JSON.parse(repairCommonJsonQuirks(balanced));
        }
    }
    throw new Error('Model response did not contain a valid JSON object.');
}
//# sourceMappingURL=jsonRepair.js.map