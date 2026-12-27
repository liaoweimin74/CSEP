import { useCallback, useEffect, useState } from "react";
import { Button, DatePicker, Input, Select, Space, Table, Tag, Typography } from "antd";
import type { ColumnsType } from "antd/es/table";
import type { Dayjs } from "dayjs";import { ReloadOutlined, SearchOutlined } from "@ant-design/icons";
import { api } from "../../api/client";
import {
  AUDIT_RESULT_META,
  formatAuditTime,
  type AuditLogItem,
  type AuditLogQuery,
  type PagedAuditLogs,
} from "../../api/system";

const { Title, Text } = Typography;
const { RangePicker } = DatePicker;

/** 角色 → 展示文案（与 auth/roles 一致） */
const ROLE_LABELS: Record<string, string> = {
  STUDENT: "学生",
  ENTERPRISE: "企业",
  EMPLOYMENT_ADMIN: "就业办管理员",
  SYSTEM_ADMIN: "系统管理员",
};

/**
 * P51 操作日志审计（F10-03，系统管理员专属）：
 * 时间范围/操作类型/操作人/对象/结果/关键字筛选 + 分页表格；
 * 日志由各业务模块写入（数据库层不可篡改），本页只读查询。
 * 路由：/sys/logs（SYSTEM_ADMIN 角色）。
 */
export function AuditLogsPage() {
  const [data, setData] = useState<PagedAuditLogs | null>(null);
  const [loading, setLoading] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  // 筛选条件（输入态）与已提交态分离，点「查询」才生效
  const [range, setRange] = useState<[Dayjs | null, Dayjs | null] | null>(null);
  const [action, setAction] = useState("");
  const [actorName, setActorName] = useState("");
  const [targetType, setTargetType] = useState("");
  const [result, setResult] = useState<AuditLogItem["result"] | undefined>(undefined);
  const [keyword, setKeyword] = useState("");
  const [query, setQuery] = useState<AuditLogQuery>({});

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const { data: res } = await api.get<PagedAuditLogs>("/system/audit-logs", {
        params: { ...query, page, pageSize },
      });
      setData(res);
    } catch {
      // 错误提示由 axios 拦截器统一弹出
    } finally {
      setLoading(false);
    }
  }, [query, page, pageSize]);

  useEffect(() => {
    void fetchData();
  }, [fetchData]);

  const search = () => {
    const [start, end] = range ?? [null, null];
    setQuery({
      action: action.trim() || undefined,
      actorName: actorName.trim() || undefined,
      targetType: targetType.trim() || undefined,
      result,
      start: start ? start.startOf("day").toISOString() : undefined,
      end: end ? end.endOf("day").toISOString() : undefined,
      keyword: keyword.trim() || undefined,
    });
    setPage(1);
  };

  const reset = () => {
    setRange(null);
    setAction("");
    setActorName("");
    setTargetType("");
    setResult(undefined);
    setKeyword("");
    setQuery({});
    setPage(1);
  };

  const columns: ColumnsType<AuditLogItem> = [
    {
      title: "时间",
      dataIndex: "createdAt",
      width: 150,
      render: (iso: string) => formatAuditTime(iso),
    },
    {
      title: "操作人",
      dataIndex: "actorName",
      width: 160,
      render: (name: string | null, row) =>
        name ? (
          <Space size={6}>
            <span>{name}</span>
            {row.actorRole && (
              <Tag style={{ marginInlineEnd: 0 }}>{ROLE_LABELS[row.actorRole] ?? row.actorRole}</Tag>
            )}
          </Space>
        ) : (
          <Text type="secondary">系统任务</Text>
        ),
    },
    {
      title: "操作",
      dataIndex: "action",
      width: 200,
      render: (actionKey: string) => (
        <Text code style={{ fontSize: 12 }}>
          {actionKey}
        </Text>
      ),
    },
    {
      title: "对象",
      width: 200,
      ellipsis: true,
      render: (_, row) =>
        row.targetType ? (
          <span style={{ fontSize: 12 }}>
            {row.targetType}
            {row.targetId ? ` · ${row.targetId}` : ""}
          </span>
        ) : (
          "-"
        ),
    },
    {
      title: "结果",
      dataIndex: "result",
      width: 90,
      render: (r: AuditLogItem["result"]) => {
        const meta = AUDIT_RESULT_META[r];
        return meta ? <Tag color={meta.color}>{meta.label}</Tag> : r;
      },
    },
    { title: "IP", dataIndex: "ipAddress", width: 120, render: (ip: string | null) => ip ?? "-" },
    {
      title: "说明",
      dataIndex: "reason",
      ellipsis: true,
      render: (reason: string | null) => reason ?? "-",
    },
  ];

  return (
    <div>
      <div style={{ marginBottom: 16 }}>
        <Title level={4} style={{ marginBottom: 4 }}>
          操作日志审计
        </Title>
        <Text type="secondary">
          全平台操作留痕查询（F10-03）；日志写入后不可篡改，支持按条件追溯
        </Text>
      </div>

      <Space wrap style={{ marginBottom: 16 }} size={8}>
        <RangePicker
          style={{ width: 240 }}
          value={range?.[0] && range?.[1] ? [range[0], range[1]] : null}
          onChange={(v) => setRange(v)}
          placeholder={["开始日期", "结束日期"]}
        />
        <Input
          style={{ width: 170 }}
          placeholder="操作类型（如 auth.login）"
          value={action}
          onChange={(e) => setAction(e.target.value)}
          onPressEnter={search}
        />
        <Input
          style={{ width: 120 }}
          placeholder="操作人"
          value={actorName}
          onChange={(e) => setActorName(e.target.value)}
          onPressEnter={search}
        />
        <Input
          style={{ width: 130 }}
          placeholder="对象类型"
          value={targetType}
          onChange={(e) => setTargetType(e.target.value)}
          onPressEnter={search}
        />
        <Select
          style={{ width: 110 }}
          placeholder="结果"
          allowClear
          value={result}
          onChange={(v) => setResult(v)}
          options={Object.entries(AUDIT_RESULT_META).map(([value, meta]) => ({
            value,
            label: meta.label,
          }))}
        />
        <Input
          style={{ width: 160 }}
          placeholder="关键字"
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
          onPressEnter={search}
        />
        <Button type="primary" icon={<SearchOutlined />} onClick={search}>
          查询
        </Button>
        <Button icon={<ReloadOutlined />} onClick={reset}>
          重置
        </Button>
      </Space>

      <Table<AuditLogItem>
        rowKey="id"
        columns={columns}
        dataSource={data?.items ?? []}
        loading={loading}
        size="middle"
        pagination={{
          current: page,
          pageSize,
          total: data?.total ?? 0,
          showSizeChanger: true,
          showTotal: (total) => `共 ${total} 条`,
          onChange: (p, ps) => {
            setPage(p);
            setPageSize(ps);
          },
        }}
      />
    </div>
  );
}
