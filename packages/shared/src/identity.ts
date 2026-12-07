/**
 * 作者身份：git 给的是（名字，邮箱）对，同一个人可以有好几对。
 * 两对是不是同一个人只有一条规则（`samePerson`）：两对的键有一个相同。每对有两个键：名字键、邮箱键。
 */

/** 一个（名字，邮箱）对，都是 mailmap 之后的。邮箱可以是空串。 */
export interface Contact {
  readonly name: string;
  readonly email: string;
}

/**
 * User 按钮选出的一个人。`me` 表示选的是「Me」那一项（按钮上写 `Me`，不写名字）。
 * `contacts` 是选的那一刻这个人的全部身份，过滤时每一对各查一次。
 */
export interface PickedAuthor {
  readonly name: string;
  readonly me: boolean;
  readonly contacts: readonly Contact[];
}

export interface CountedContact extends Contact {
  readonly count: number;
}

/** 分好组的一个人：选中后交回的 `author`、选择框里灰字写的邮箱（锚点的）、他全部身份的提交数之和。 */
export interface AuthorGroup {
  readonly author: PickedAuthor;
  readonly email: string;
  readonly count: number;
}

/** 名字恰好是两个词、中间隔一个空白或 ASCII 标点（`John Smith`、`john.smith`）。 */
const TWO_WORDS = /^(\w+)[!-/:-@[-`{-~ \t\n\v\f\r](\w+)$/;
const PRINTABLE_ASCII = /^[ -~]*$/;

/**
 * 名字键：两个词的写成小写 `first last`；否则全是可打印 ASCII 的转小写，其余原样。名字为空没有键。
 */
function nameKey(name: string): string | undefined {
  if (name === "") return undefined;
  const words = TWO_WORDS.exec(name);
  if (words !== null) return `${(words[1] ?? "").toLowerCase()} ${(words[2] ?? "").toLowerCase()}`;
  return PRINTABLE_ASCII.test(name) ? name.toLowerCase() : name;
}

/**
 * 邮箱键：`@` 前那段按名字键的规则写（`john.smith@x.com` 与名字 `John Smith` 同键，同 IDEA 的
 * `getNameFromEmail`）；没有 `@` 前那段的用整个邮箱转小写。邮箱为空没有键。
 */
function emailKey(email: string): string | undefined {
  const at = email.indexOf("@");
  return at > 0 ? nameKey(email.slice(0, at)) : email === "" ? undefined : email.toLowerCase();
}

/** 两对是不是同一个人：键有一个相同（名字对名字、邮箱对邮箱、名字对邮箱都比）。只两两比较，不传递。 */
export function samePerson(a: Contact, b: Contact): boolean {
  const keysOfB = [nameKey(b.name), emailKey(b.email)];
  return [nameKey(a.name), emailKey(a.email)].some(
    (key) => key !== undefined && keysOfB.includes(key),
  );
}

/** 显示用的名字：名字，没有就用邮箱 `@` 前那段，再没有用整个邮箱。 */
export function displayName({ name, email }: Contact): string {
  if (name !== "") return name;
  const at = email.indexOf("@");
  return at > 0 ? email.slice(0, at) : email;
}

function plain({ name, email }: Contact): Contact {
  return { name, email };
}

/**
 * 把一批身份分成一个个人。`counted` 按提交数从多到少排（先出现的当锚点）。
 * 有 `me` 时它是第一组，锚点是「我」，`counted` 里与它相同的并进来；其余的按顺序取还没归组的当锚点，
 * 与锚点相同的并进来。组按锚点的顺序排，「我」永远第一。
 */
export function groupAuthors(
  counted: readonly CountedContact[],
  me: Contact | undefined,
): AuthorGroup[] {
  let rest = [...counted];
  const takeSame = (anchor: Contact): CountedContact[] => {
    const same = rest.filter((contact) => samePerson(anchor, contact));
    rest = rest.filter((contact) => !same.includes(contact));
    return same;
  };
  const total = (members: readonly CountedContact[]): number =>
    members.reduce((sum, member) => sum + member.count, 0);

  const groups: AuthorGroup[] = [];
  if (me !== undefined) {
    const members = takeSame(me);
    const others = members.filter(({ name, email }) => name !== me.name || email !== me.email);
    groups.push({
      author: { name: displayName(me), me: true, contacts: [me, ...others].map(plain) },
      email: me.email,
      count: total(members),
    });
  }
  for (let anchor = rest[0]; anchor !== undefined; anchor = rest[0]) {
    rest = rest.slice(1);
    const members = [anchor, ...takeSame(anchor)];
    groups.push({
      author: { name: displayName(anchor), me: false, contacts: members.map(plain) },
      email: anchor.email,
      count: total(members),
    });
  }
  return groups;
}
