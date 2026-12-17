const { parse } = require("parse5");
const { isValidModId } = require("./validation");

function* elements(root) {
  const pending = [root];
  while (pending.length) {
    const node = pending.pop();
    if (node.tagName) yield node;
    if (node.childNodes) {
      for (let i = node.childNodes.length - 1; i >= 0; i--) pending.push(node.childNodes[i]);
    }
  }
}

function attr(node, name) {
  return node.attrs?.find(attribute => attribute.name === name)?.value;
}

// Read only Steam's own DayZ item sidebar. Error, collection, age-gated, and
// unrecognized pages do not establish that the item has no requirements.
function readWorkshopRequirements(html, itemId) {
  if (typeof html !== "string" || !isValidModId(itemId)) return null;
  let sidebar;
  let subscription;
  for (const node of elements(parse(html))) {
    if (attr(node, "id") === "rightContents") sidebar = node;
    if (attr(node, "id") === "SubscribeItemBtn") subscription = attr(node, "onclick");
  }
  const identity = subscription?.match(/^\s*SubscribeItem\(\s*'(\d+)'\s*,\s*'221100'\s*\)\s*;?\s*$/);
  if (!sidebar || identity?.[1] !== itemId) return null;

  let requiredSection;
  let hasCreatorPanel = false;
  let hasRequiredHeading = false;
  for (const node of elements(sidebar)) {
    const classes = (attr(node, "class") || "").split(/\s+/);
    if (classes.includes("creatorsBlock")) hasCreatorPanel = true;
    if (classes.includes("rightSectionTopTitle") &&
        node.childNodes.some(child => child.value?.trim() === "Required items")) hasRequiredHeading = true;
    if (attr(node, "id") === "RequiredItems") requiredSection = node;
  }
  if (!requiredSection) return hasCreatorPanel && !hasRequiredHeading ? [] : null;
  const ids = new Set();
  for (const node of elements(requiredSection)) {
    if (node.tagName !== "a") continue;
    const href = attr(node, "href") || "";
    const match = /^https:\/\/steamcommunity\.com\/(?:workshop|sharedfiles)\/filedetails\/\?id=(\d+)$/.exec(href);
    if (!match || !isValidModId(match[1])) return null;
    ids.add(match[1]);
  }
  return ids.size ? [...ids] : null;
}

module.exports = { readWorkshopRequirements };
