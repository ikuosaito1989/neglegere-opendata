type Part = { path: string; start: number; count: number };
type Row = Record<string, string>;
type Groups = Map<string, Part[]>;

export function relatedIndexes(directory: string, mode: "town" | "block" | "postal", save: (path: string, content: string) => Promise<void>) {
  const towns = new Map<string, Groups>();
  const blocks = new Map<string, Map<string, Groups>>();
  const postal: Groups = new Map();
  function record(groups: Groups, key: string, path: string, start: number) {
    let parts = groups.get(key);
    if (!parts) {
      parts = [];
      groups.set(key, parts);
    }
    const last = parts.at(-1);
    if (last && last.path === path && last.start + last.count === start) last.count++;
    else parts.push({ path, start, count: 1 });
  }
  function group<T>(index: Map<string, T>, code: string, create: () => T) {
    let groups = index.get(code);
    if (!groups) {
      groups = create();
      index.set(code, groups);
    }
    return groups;
  }
  const base = directory + "/related";
  const write = (path: string, value: unknown) => save(base + "/" + path + ".json", JSON.stringify(value) + "\n");
  return {
    add(row: Row, path: string, start: number) {
      if (!Object.hasOwn(row, "machiaza_id")) throw new Error("Missing source column machiaza_id");
      record(group(towns, row.lg_code, () => new Map()), row.machiaza_id, path, start);
      if (mode === "block") {
        if (!Object.hasOwn(row, "blk_id")) throw new Error("Missing source column blk_id");
        const city = group(blocks, row.lg_code, () => new Map());
        record(group(city, row.machiaza_id, () => new Map()), row.blk_id, path, start);
      }
      if (mode === "postal") {
        if (!Object.hasOwn(row, "post_code")) throw new Error("Missing source column post_code");
        record(postal, row.post_code, path, start);
      }
    },
    forCity(code: string) {
      const groups = towns.get(code);
      if (!groups) throw new Error("Missing town index for " + code);
      const cityBlocks = blocks.get(code);
      return {
        machiaza_id: Object.fromEntries(groups),
        ...(cityBlocks && { blk_id: Object.fromEntries([...cityBlocks].map(([town, ids]) => [town, Object.fromEntries(ids)])) }),
      };
    },
    async writePostalIndex() {
      if (mode !== "postal") return;
      const keys = [...postal.keys()].sort();
      const shards: { first: string; last: string; path: string }[] = [];
      for (let offset = 0; offset < keys.length; offset += 5000) {
        const bucket = keys.slice(offset, offset + 5000);
        const name = "post-code/" + (shards.length + 1);
        await write(name, Object.fromEntries(bucket.map(key => [key, postal.get(key)])));
        shards.push({ first: bucket[0], last: bucket[bucket.length - 1], path: "/" + base + "/" + name + ".json" });
      }
      await write("post-code", { shards });
    },
  };
}
