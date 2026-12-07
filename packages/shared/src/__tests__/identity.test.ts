import { describe, expect, it } from "vitest";
import { displayName, groupAuthors, samePerson } from "../identity.js";

describe("samePerson", () => {
  it("名字键相同：两个词的不分大小写、不分分隔符", () => {
    const john = { name: "John Smith", email: "a@x" };
    expect(samePerson(john, { name: "john.smith", email: "b@y" })).toBe(true);
    expect(samePerson(john, { name: "JOHN_SMITH", email: "" })).toBe(true);
    expect(samePerson(john, { name: "John Smythe", email: "c@z" })).toBe(false);
  });

  it("名字键：其余的可打印 ASCII 转小写，非 ASCII 原样", () => {
    expect(samePerson({ name: "Bob", email: "" }, { name: "bob", email: "" })).toBe(true);
    expect(samePerson({ name: "张三", email: "" }, { name: "张三", email: "" })).toBe(true);
    expect(samePerson({ name: "Émile", email: "" }, { name: "émile", email: "" })).toBe(false);
  });

  it("邮箱 @ 前那段相同：域名不同、大小写不同也是同一个人", () => {
    const ann = { name: "a", email: "Ann@X.com" };
    expect(samePerson(ann, { name: "b", email: "ann@x.com" })).toBe(true);
    expect(samePerson(ann, { name: "b", email: "ann@y.org" })).toBe(true);
    expect(samePerson(ann, { name: "b", email: "bob@x.com" })).toBe(false);
  });

  it("邮箱 @ 前那段和名字比（同 IDEA）：john.smith@x 与 John Smith 同一个人", () => {
    const john = { name: "John Smith", email: "j@a.com" };
    expect(samePerson(john, { name: "x", email: "john.smith@b.com" })).toBe(true);
    expect(samePerson(john, { name: "x", email: "jsmith@b.com" })).toBe(false);
  });

  it("名字或邮箱为空时不拿空去比", () => {
    expect(samePerson({ name: "", email: "" }, { name: "", email: "" })).toBe(false);
    expect(samePerson({ name: "a", email: "" }, { name: "b", email: "" })).toBe(false);
  });
});

describe("displayName", () => {
  it("名字，没有就用邮箱 @ 前那段，再没有用整个邮箱", () => {
    expect(displayName({ name: "Ann", email: "a@x" })).toBe("Ann");
    expect(displayName({ name: "", email: "ann@x" })).toBe("ann");
    expect(displayName({ name: "", email: "@x" })).toBe("@x");
  });
});

describe("groupAuthors", () => {
  const c = (name: string, email: string, count: number) => ({ name, email, count });

  it("同名或同邮箱的并成一组，锚点是提交最多的那对，组数之和不变", () => {
    const groups = groupAuthors(
      [
        c("Ann Lee", "ann@x", 5),
        c("Bob", "bob@x", 4),
        c("A. Lee", "ann@x", 2),
        c("ann.lee", "z@x", 1),
      ],
      undefined,
    );
    expect(groups.map((g) => [g.author.name, g.email, g.count])).toEqual([
      ["Ann Lee", "ann@x", 8],
      ["Bob", "bob@x", 4],
    ]);
    expect(groups[0]?.author.contacts).toEqual([
      { name: "Ann Lee", email: "ann@x" },
      { name: "A. Lee", email: "ann@x" },
      { name: "ann.lee", email: "z@x" },
    ]);
  });

  it("Me 永远第一组，列表里与它相同的并进来；没提交过的 Me 只含自己", () => {
    const me = { name: "Bob", email: "bob@x" };
    const [first, second] = groupAuthors([c("Ann", "ann@x", 5), c("bob", "b2@x", 3)], me);
    expect(first?.author).toEqual({
      name: "Bob",
      me: true,
      contacts: [me, { name: "bob", email: "b2@x" }],
    });
    expect(first?.count).toBe(3);
    expect(second?.author.name).toBe("Ann");

    const [alone] = groupAuthors([], me);
    expect(alone?.author.contacts).toEqual([me]);
    expect(alone?.count).toBe(0);
  });
});
