import { expect, it } from "vitest";
import { replyAuthors } from "../src/builtin-plugins/bot-mode/botReplyAuthors";

function reply(from: string, name = "联调助理") {
  return { from, name, id: from + name, at: 1, text: "复测通过" };
}

it("同名新老助理按群成员身份区分，离群助理的历史回复仍可单独筛选", () => {
  const old = reply("former");
  const { options, labelFor } = replyAuthors([reply("active"), old], ["active"]);
  expect(options.slice(1)).toEqual([
    { value: "active", label: "联调助理" },
    { value: "former", label: "联调助理（已离群）" },
  ]);
  expect(labelFor(old)).toBe("联调助理（已离群）");
});

it("同名在群助理的选项与原回复可区分，改名前后使用同一个筛选项", () => {
  const first = reply("alpha");
  const second = reply("beta");
  const renamed = reply("alpha", "验收助理");
  const { options, labelFor } = replyAuthors([renamed, second, first], ["alpha", "beta"]);
  expect(options.slice(1)).toEqual([
    { value: "alpha", label: "验收助理" },
    { value: "beta", label: "联调助理 · beta" },
  ]);
  expect(labelFor(first)).toBe("联调助理 · alpha");
  expect(labelFor(second)).toBe("联调助理 · beta");
});
