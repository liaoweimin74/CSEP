import { useCallback, useEffect, useMemo, useState } from "react";
import {
  App,
  Button,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Spin,
  Switch,
  Table,
  Tag,
  Typography,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import { EditOutlined, ReloadOutlined, SafetyOutlined } from "@ant-design/icons";
import { api } from "../../api/client";
import { categoryMeta, type SystemConfigItem } from "../../api/system";

const { Title, Text } = Typography;
const { TextArea } = Input;

/** 值编辑形态（按现有值类型推导） */
type ValueKind = "string" | "number" | "boolean" | "json";

function valueKind(value: unknown): ValueKind {
  if (typeof value === "number") return "number";
  if (typeof value === "boolean") return "boolean";
  if (value !== null && value !== undefined && typeof value === "object") return "json";
  return "string";
}

/** 表格行 = 配置项（补充编辑所需派生字段） */
type ConfigRow = SystemConfigItem;

/**
 * P50 系统配置管理（F10-02，系统管理员专属）：
 * - 读取：邮件/短信/AI 网关等运行配置列表，按分类筛选；
 * - 敏感值（isSecret）掩码显示（****abcd），编辑留空保持原值，新值由后端加密落库；
 * - 更新：保存写审计日志（可追溯）。
 * 路由：/sys/config（SYSTEM_ADMIN 角色）。账号权限管理（F10-01）见 /sys/accounts。
 */
export function SystemConfigPage() {
  const [rows, setRows] = useState<ConfigRow[] | null>(null);
  const [category, setCategory] = useState<string | undefined>(undefined);
  const [editing, setEditing] = useState<ConfigRow | null>(null);
  const [draftValue, setDraftValue] = useState<string>("");
  const [draftDescription, setDraftDescription] = useState<string>("");
  const [saving, setSaving] = useState(false);
  const { message } = App.useApp();

  const load = useCallback(async () => {
    try {
      const { data: res } = await api.get<{ items: ConfigRow[] }>("/system/configs");
      setRows(res.items);
    } catch {
      // 错误提示由 axios 拦截器统一弹出
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const categories = useMemo(() => {
    const set = new Set<string>((rows ?? []).map((r) => r.category));
    return Array.from(set).sort();
  }, [rows]);

  const filtered = useMemo(
    () => (rows ?? []).filter((r) => !category || r.category === category),
    [rows, category],
  );

  const openEdit = (row: ConfigRow) => {
    setEditing(row);
    setDraftDescription(row.description ?? "");
    if (row.isSecret) {
      // 敏感项不回填明文/掩码，留空 = 保持原值
      setDraftValue("");
    } else if (valueKind(row.value) === "json") {
      setDraftValue(JSON.stringify(row.value, null, 2));
    } else if (row.value === null || row.value === undefined) {
      setDraftValue("");
    } else {
      setDraftValue(String(row.value));
    }
  };

  const save = async () => {
    if (!editing) return;
    const payload: Record<string, unknown> = { description: draftDescription || undefined };
    if (editing.isSecret) {
      // 留空 = 不修改；提交明文由后端加密存储
      if (draftValue.trim()) payload.value = draftValue;
    } else if (draftValue.trim() === "") {
      payload.value = "";
    } else {
      const kind = valueKind(editing.value);
      if (kind === "number") {
        const num = Number(draftValue);
        if (Number.isNaN(num)) {
          void message.error("配置值须为数字");
          return;
        }
        payload.value = num;
      } else if (kind === "boolean") {
        payload.value = draftValue === "true";
      } else if (kind === "json") {
        try {
          payload.value = JSON.parse(draftValue) as unknown;
        } catch {
          void message.error("配置值须为合法 JSON");
          return;
        }
      } else {
        payload.value = draftValue;
      }
    }

    setSaving(true);
    try {
      await api.put(`/system/configs/${encodeURIComponent(editing.key)}`, payload);
      void message.success("配置已保存");
      setEditing(null);
      await load();
    } catch {
      // 校验错误由拦截器统一提示
    } finally {
      setSaving(false);
    }
  };

  const columns: ColumnsType<ConfigRow> = [
    {
      title: "配置键",
      dataIndex: "key",
      width: 280,
      render: (key: string, row) => (
        <Space size={6}>
          <Text code style={{ fontSize: 13 }}>
            {key}
          </Text>
          {row.isSecret && (
            <Tag color="red" style={{ marginInlineEnd: 0 }}>
              敏感
            </Tag>
          )}
        </Space>
      ),
    },
    {
      title: "分类",
      dataIndex: "category",
      width: 110,
      render: (categoryKey: string) => {
        const meta = categoryMeta(categoryKey);
        return <Tag color={meta.color}>{meta.label}</Tag>;
      },
    },
    {
      title: "说明",
      dataIndex: "description",
      ellipsis: true,
      render: (desc: string | null) => desc ?? "-",
    },
    {
      title: "当前值",
      dataIndex: "value",
      width: 220,
      render: (value: unknown, row) => {
        if (!row.hasValue) return <Text type="secondary">未配置</Text>;
        if (row.isSecret) {
          return (
            <Space size={4}>
              <SafetyOutlined style={{ color: "#dc2626" }} />
              <Text type="secondary" style={{ fontFamily: "monospace" }}>
                {String(value)}
              </Text>
            </Space>
          );
        }
        return (
          <Text style={{ fontFamily: "monospace", fontSize: 13 }}>
            {typeof value === "object" ? JSON.stringify(value) : String(value)}
          </Text>
        );
      },
    },
    {
      title: "最近更新",
      width: 180,
      render: (_, row) => (
        <Text type="secondary" style={{ fontSize: 12 }}>
          {row.updatedAt ? row.updatedAt.slice(0, 16).replace("T", " ") : "-"}
          {row.updatedByName ? ` · ${row.updatedByName}` : ""}
        </Text>
      ),
    },
    {
      title: "操作",
      width: 90,
      render: (_, row) => (
        <Button size="small" icon={<EditOutlined />} onClick={() => openEdit(row)}>
          编辑
        </Button>
      ),
    },
  ];

  if (!rows) {
    return (
      <div style={{ display: "flex", justifyContent: "center", padding: 64 }}>
        <Spin />
      </div>
    );
  }

  return (
    <div>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: 16,
          gap: 12,
          flexWrap: "wrap",
        }}
      >
        <div>
          <Title level={4} style={{ marginBottom: 4 }}>
            系统配置
          </Title>
          <Text type="secondary">
            邮件/短信/AI 网关等运行配置（F10-02）；敏感密钥加密存储、掩码显示，保存留痕可追溯
          </Text>
        </div>
        <Space>
          <Select
            allowClear
            placeholder="全部分类"
            style={{ width: 160 }}
            value={category}
            onChange={(v) => setCategory(v)}
            options={categories.map((c) => ({ value: c, label: categoryMeta(c).label }))}
          />
          <Button icon={<ReloadOutlined />} onClick={() => void load()}>
            刷新
          </Button>
        </Space>
      </div>

      <Table<ConfigRow>
        rowKey="key"
        columns={columns}
        dataSource={filtered}
        pagination={false}
        size="middle"
      />

      <Modal
        title={`编辑配置：${editing?.key ?? ""}`}
        open={!!editing}
        onOk={() => void save()}
        onCancel={() => setEditing(null)}
        confirmLoading={saving}
        okText="保存"
        cancelText="取消"
        destroyOnClose
      >
        {editing?.isSecret ? (
          <Space direction="vertical" style={{ width: "100%" }} size={12}>
            <Text type="secondary">
              已配置值：{editing.hasValue ? String(editing.value) : "未配置"}。留空表示保持原值；
              新值提交后由服务端加密存储，仅显示掩码。
            </Text>
            <Input.Password
              placeholder={editing.hasValue ? "输入新密钥（留空保持不变）" : "输入密钥"}
              value={draftValue}
              onChange={(e) => setDraftValue(e.target.value)}
              autoComplete="new-password"
            />
          </Space>
        ) : (
          <Space direction="vertical" style={{ width: "100%" }} size={12}>
            {valueKind(editing?.value) === "boolean" ? (
              <Switch
                checked={draftValue === "true"}
                onChange={(v) => setDraftValue(String(v))}
                checkedChildren="开启"
                unCheckedChildren="关闭"
              />
            ) : valueKind(editing?.value) === "number" ? (
              <InputNumber
                style={{ width: "100%" }}
                value={draftValue === "" ? undefined : Number(draftValue)}
                onChange={(v) => setDraftValue(v === null ? "" : String(v))}
              />
            ) : valueKind(editing?.value) === "json" ? (
              <TextArea rows={6} value={draftValue} onChange={(e) => setDraftValue(e.target.value)} />
            ) : (
              <Input value={draftValue} onChange={(e) => setDraftValue(e.target.value)} />
            )}
          </Space>
        )}
        <div style={{ marginTop: 16 }}>
          <Text type="secondary" style={{ display: "block", marginBottom: 4 }}>
            配置说明
          </Text>
          <Input
            value={draftDescription}
            maxLength={255}
            onChange={(e) => setDraftDescription(e.target.value)}
            placeholder="展示用途说明（可选）"
          />
        </div>
      </Modal>
    </div>
  );
}
