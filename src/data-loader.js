const DATA_FILES = Object.freeze({
  monsters: 'monster.json',
  props: 'prop.json',
  doors: 'door.json',
  npcs: 'npc.json',
  events: 'event.json',
  rules: 'rules.json',
  floors: 'floors.json',
  global: 'global.json',
});

export async function loadDatasets(baseUrl = './data') {
  const entries = await Promise.all(
    Object.entries(DATA_FILES).map(async ([key, file]) => {
      const response = await fetch(`${baseUrl}/${file}`);
      if (!response.ok) throw new Error(`无法加载数据文件 ${file}: ${response.status}`);
      return [key, await response.json()];
    }),
  );
  return Object.fromEntries(entries);
}

export const dataFiles = DATA_FILES;
