export function createClassroomService(request) {

const root = '/jwapp/sys/kxjas/modules/kxjscx';
const qianweiBuildingIds = new Set(['117', '84', '96', '20332', '100']);
let initialization;
async function initialize() {
  initialization ||= request('/jwapp/sys/kxjas/*default/index.do').catch(error => {
    initialization = undefined;
    throw error;
  });
  await initialization;
}

async function data(endpoint, parameters, name) {
  await initialize();
  const payload = JSON.parse(await request(endpoint, parameters));
  if (String(payload.code) !== '0' || !payload.datas?.[name]?.rows) {
    throw new Error('教务返回数据异常，请检查登录状态。');
  }
  return payload.datas[name];
}

async function options() {
  const campuses = await data('/jwapp/code/83a986fc-e677-400e-99a4-c7bb39c2ca35.do', {}, 'code');
  const types = await data('/jwapp/code/79ee3ac8-c638-442b-ba24-15d6f5e79797.do', {}, 'code');
  const simplify = rows => rows.map(({ id, name }) => ({ id, name }));
  return { campuses: simplify(campuses.rows), types: simplify(types.rows) };
}

async function buildings(campus) {
  const querySetting = JSON.stringify([{ name: 'XXXQDM', caption: '校区', linkOpt: 'AND', builder: 'm_value_equal', value: campus }]);
  const result = await data(`${root}/gjxqcxjxl.do`, { querySetting, pageSize: '1000', pageNumber: '1' }, 'gjxqcxjxl');
  if (result.rows.length !== Number(result.totalSize)) throw new Error('教学楼列表未完整返回，请稍后重试。');
  return result.rows
    .filter(row => row.XXXQDM === campus && (campus !== '01' || qianweiBuildingIds.has(row.JXLDM)))
    .map(row => ({ id: row.JXLDM, name: row.JXLMC }));
}

function validate(input) {
  const values = Object.fromEntries(input);
  if (!['free', 'change'].includes(values.mode)) throw new Error('请选择查询方式。');
  if (!/^\d{2}$/.test(values.campus || '') || !/^\d*$/.test(values.building || '') || !/^\d{2}$/.test(values.type || '')) throw new Error('筛选选项无效。');
  if (values.campus === '01' && values.building && !qianweiBuildingIds.has(values.building)) throw new Error('请选择前卫校区列表中的教学楼。');
  const date = new Date(`${values.date}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(values.date || '') || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== values.date) throw new Error('请选择有效日期。');
  for (const prefix of values.mode === 'change' ? ['a', 'b'] : ['b']) {
    const start = Number(values[`${prefix}Start`]);
    const end = Number(values[`${prefix}End`]);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || start > end) throw new Error('节次需为正整数，开始节次应小于或等于结束节次。');
  }
  return values;
}

const roomKey = room => JSON.stringify([room.XXXQDM, room.JXLDM, room.JASMC]);

async function freeRooms(input, prefix) {
  const result = await data(`${root}/cxkxjs.do`, {
    XXXQDM: input.campus, JXLDM: input.building, JASLXDM: input.type,
    KXRQ: input.date, KSJC: input[`${prefix}Start`], JSJC: input[`${prefix}End`],
  }, 'cxkxjs');
  if (result.rows.length !== Number(result.totalSize)) throw new Error('教务返回的教室列表不完整，本次查询已停止，请重试。');
  // The upstream building filter can also match shorter codes. Enforce the selected scope.
  return result.rows.filter(room => room.XXXQDM === input.campus
    && room.JASLXDM === input.type
    && (input.campus !== '01' || qianweiBuildingIds.has(room.JXLDM))
    && (!input.building || room.JXLDM === input.building));
}

async function query(input) {
  let rows = await freeRooms(input, 'b');
  if (input.mode === 'change') {
    const freeEarlier = new Set((await freeRooms(input, 'a')).map(roomKey));
    rows = rows.filter(room => !freeEarlier.has(roomKey(room)));
  }
  return {
    queriedAt: new Date().toISOString(), input,
    rooms: [...new Map(rows.map(room => [roomKey(room), room])).values()].map(room => ({
      name: room.JASMC, building: room.JXLDM_DISPLAY, type: room.JASLXDM_DISPLAY,
      seats: room.SKZWS, periods: room.KXJC, time: room.KXSJ,
    })),
  };
}

return { options, buildings, query, validate };
}
