// Pure ordering rules for the project-items tree, including nested items and legacy group storage.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  canMoveNode, canonicalTree, groupKey, legacyTree, moveNode, parentOf, RAIL_ROOT, reconcileTree, removeNode, sameTree,
} from "../rail-tree.ts";

const folders = [{ id: "a", name: "A" }, { id: "b", name: "B" }];

describe("rail-tree", () => {
  it("preserves hidden parents across stored reloads and promotes their children only on confirmed deletion", () => {
    const tree = {
      [RAIL_ROOT]: [groupKey("a"), groupKey("b")],
      a: ["thing:board"],
      b: [],
      "thing:board": ["session:child", "thing:canvas"],
      "session:child": [],
      "thing:canvas": [],
    };
    const off = reconcileTree(folders, tree, ["session:child"]);
    assert.deepEqual(off, tree);
    const reloaded: typeof tree = JSON.parse(JSON.stringify(off));
    assert.deepEqual(reconcileTree(folders, reloaded, []), tree);
    assert.deepEqual(reconcileTree(folders, reloaded, ["thing:board", "thing:canvas", "session:child"]), tree);
    const removed = removeNode(reloaded, "thing:board");
    assert.deepEqual(removed.a, ["session:child", "thing:canvas"]);
    assert.equal(removed["thing:board"], undefined);
    assert.deepEqual(reconcileTree(folders, removed, ["session:child"]), removed);
  });

  it("reads legacy folder memberships and appends unassigned items to the root", () => {
    const legacy = legacyTree(folders, { "session:1": "a", "thing:2": "b" });
    assert.deepEqual(legacy, {
      [RAIL_ROOT]: [groupKey("a"), groupKey("b")],
      a: ["session:1"],
      b: ["thing:2"],
    });
    const tree = canonicalTree(folders, undefined, { "session:1": "a", "thing:2": "b" }, ["session:1", "session:3", "thing:2"]);
    assert.deepEqual(tree, {
      [RAIL_ROOT]: [groupKey("a"), groupKey("b"), "session:3"],
      a: ["session:1"],
      b: ["thing:2"],
      "session:1": [],
      "session:3": [],
      "thing:2": [],
    });
  });

  it("allows items to parent other items and groups, removes duplicates and unknown nodes", () => {
    const tree = {
      [RAIL_ROOT]: [groupKey("a"), "thing:2", groupKey("b")],
      a: ["session:1", "thing:2", "missing", groupKey("b")],
      b: ["session:1", "missing"],
      "session:1": ["thing:2"],
      "thing:2": ["session:3"],
    };
    const canonical = canonicalTree(folders, tree, {}, ["session:1", "thing:2", "session:3"]);
    assert.deepEqual(canonical, {
      [RAIL_ROOT]: [groupKey("a")],
      a: ["session:1", groupKey("b")],
      b: [],
      "session:1": ["thing:2"],
      "thing:2": ["session:3"],
      "session:3": [],
    });
  });

  it("moves items before and after any item or group, and into items or groups", () => {
    const tree = { [RAIL_ROOT]: ["session:1", "thing:2"], a: [], "session:1": [], "thing:2": [] };
    const moved = moveNode(tree, "session:1", RAIL_ROOT, 2);
    assert.deepEqual(moved[RAIL_ROOT], ["thing:2", "session:1"]);
    const movedBefore = moveNode({ ...tree, "session:1": [] }, "thing:2", RAIL_ROOT, 0);
    assert.deepEqual(movedBefore[RAIL_ROOT], ["thing:2", "session:1"]);
    const intoFolder = moveNode({ ...tree, a: ["thing:2"] }, "session:1", "a", 0);
    assert.deepEqual(intoFolder[RAIL_ROOT], ["thing:2"]);
    assert.deepEqual(intoFolder["a"], ["session:1", "thing:2"]);
    const intoItem = moveNode(tree, "thing:2", "session:1", 0);
    assert.deepEqual(intoItem[RAIL_ROOT], ["session:1"]);
    assert.deepEqual(intoItem["session:1"], ["thing:2"]);
  });

  it("moves a parent with its whole subtree and allows dragging back to the root", () => {
    const tree = {
      [RAIL_ROOT]: ["session:1"],
      "session:1": ["thing:2"],
      "thing:2": ["session:3"],
      "session:3": [],
      a: [],
    };
    const nested = moveNode(tree, "session:1", "a", 0);
    assert.deepEqual(nested[RAIL_ROOT], []);
    assert.deepEqual(nested["a"], ["session:1"]);
    assert.deepEqual(nested["session:1"], ["thing:2"]);
    assert.deepEqual(nested["thing:2"], ["session:3"]);
    const returned = moveNode(nested, "session:1", RAIL_ROOT, 0);
    assert.deepEqual(returned[RAIL_ROOT], ["session:1"]);
    assert.deepEqual(returned["a"], []);
    assert.deepEqual(returned["session:1"], ["thing:2"]);
  });

  it("refuses placing any node inside itself or one of its descendants", () => {
    const tree = {
      [RAIL_ROOT]: [groupKey("a"), groupKey("b")],
      a: ["session:1"],
      b: [],
      "session:1": ["thing:2"],
      "thing:2": [],
    };
    assert.equal(canMoveNode(tree, folders, groupKey("a"), "b"), true);
    assert.equal(canMoveNode(tree, folders, groupKey("a"), "a"), false);
    assert.equal(canMoveNode(tree, folders, "session:1", "session:1"), false);
    assert.equal(canMoveNode(tree, folders, "session:1", "thing:2"), false);
    assert.equal(canMoveNode(tree, folders, groupKey("a"), "thing:2"), false);
    assert.equal(canMoveNode(tree, folders, "thing:2", "a"), true);
    const nested = moveNode(tree, groupKey("a"), "b", 0);
    assert.deepEqual(parentOf(nested, groupKey("a")), { parent: "b", index: 0 });
    assert.equal(canMoveNode(nested, folders, groupKey("b"), "a"), false);
    assert.equal(sameTree(nested, tree), false);
  });
});
