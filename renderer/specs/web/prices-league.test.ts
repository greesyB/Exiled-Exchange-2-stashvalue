import { expect, it, vi } from "vitest";
import { nextTick, shallowRef } from "vue";

const selectedId = shallowRef("Rise");
const downloads: Array<() => void> = [];

vi.mock("@/web/Config", () => ({
  AppConfig: () => ({ coreCurrency: "exalted" }),
}));
vi.mock("@/assets/data", () => ({ ITEM_BY_REF: () => [{ name: "Orb" }] }));
vi.mock("@/web/background/Leagues", () => ({
  useLeagues: () => ({
    selectedId,
    selected: {
      get value() {
        return { id: selectedId.value, realm: "pc-ggg", isPopular: true };
      },
    },
  }),
}));
vi.mock("@/web/background/IPC", () => ({
  Host: {
    proxy: async (url: string) => {
      if (url.endsWith("item-drop.json")) return { text: async () => "[]" };
      if (url.endsWith("namespaceMap.json")) {
        const map = [{ ns: "ITEM", cx: true, url: "c", type: "Currency" }];
        const schema = JSON.stringify({ schemaVersion: 1, map });
        return { text: async () => schema };
      }
      await new Promise<void>((resolve) => downloads.push(resolve));
      const price = url.includes("/Rise/") ? 2 : 3;
      const core = `{"core":{"rates":{"exalted":100,"chaos":10},"primary":"divine","secondary":"chaos"},`;
      const line = `{"name":"Orb","primaryValue":${price},"sparkline":{"totalChange":0,"data":[]}}`;
      return {
        text: async () =>
          `${core}"itemOverviews":[{"type":"Currency","lines":[${line}]}]}`,
      };
    },
  },
}));

it("has no prices between leagues, rather than the last league's", async () => {
  const { usePoeninja } = await import("@/web/background/Prices");
  const { queuePricesFetch, findPriceByQuery, pricesLeague, pricesVersion } =
    usePoeninja();
  const price = () => findPriceByQuery({ ns: "ITEM", name: "Orb" });
  queuePricesFetch();
  await vi.waitFor(() => expect(downloads).toHaveLength(1));
  expect(pricesLeague.value).toBeNull();
  downloads[0]();
  await vi.waitFor(() => expect(pricesLeague.value).toBe("Rise"));
  expect(price()?.primaryValue).toBe(2);

  const before = pricesVersion.value;
  selectedId.value = "Fall";
  await nextTick();
  expect(pricesLeague.value).toBeNull();
  expect(pricesVersion.value).toBeGreaterThan(before); // remembered prices are dropped
  expect(price()).toBeNull();
  await vi.waitFor(() => expect(downloads).toHaveLength(2));
  downloads[1]();
  await vi.waitFor(() => expect(pricesLeague.value).toBe("Fall"));
  expect(price()?.primaryValue).toBe(3);
});
