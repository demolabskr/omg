// 화면에 보관한 조회는 그대로 두고 앱의 연결 함수를 부를 때만 달력을 싣는다.
import { wireCalendar } from "./group-text.js";
import { readCalendar } from "./options-group.js";

const DEFAULT_CALENDAR = readCalendar({}, "group");

function comparesDate(rule, columns) {
  if (!rule) return false;
  const children = rule.all ?? rule.any;
  if (children) return children.some((child) => comparesDate(child, columns));
  return ["equals", "between", "onOrBefore", "onOrAfter"].includes(rule.op)
    && columns.some(({ key, type }) => key === rule.key && type === "date");
}

export function queryRequest(query, options, calendar) {
  if (!comparesDate(query?.condition, options.columns)) return query;
  const sent = calendar ?? wireCalendar(options.group?.calendar ?? DEFAULT_CALENDAR, options.region);
  return { ...query, calendar: sent };
}

/** 쪽은 조회 자체를 받고, 나머지 연결 함수는 요청 안에 조회를 담아 받는다. */
export function connectQueries(options) {
  function connect(call, field = "query") {
    if (!call) return call;
    return function (request, context) {
      const before = field ? request[field] : request;
      const query = queryRequest(before, options);
      if (query === before) return call.call(this, request, context);
      return call.call(this, field ? { ...request, [field]: query } : query, context);
    };
  }

  const { tree, group, printing, importing } = options;
  return {
    ...options,
    loadPage: connect(options.loadPage, null),
    findCells: connect(options.findCells),
    aggregate: connect(options.aggregate),
    verifySelection: connect(options.verifySelection),
    prepareExport: connect(options.prepareExport),
    tree: tree && { ...tree, loadChildren: connect(tree.loadChildren), loadLeaves: connect(tree.loadLeaves) },
    group: group && { ...group, tree: { ...group.tree, loadLeaves: connect(group.tree.loadLeaves) } },
    printing: printing && { ...printing, check: connect(printing.check), loadRows: connect(printing.loadRows), send: connect(printing.send) },
    importing: importing && { ...importing, check: connect(importing.check, "scope") },
  };
}
