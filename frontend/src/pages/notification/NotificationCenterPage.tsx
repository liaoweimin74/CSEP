import { useCallback, useEffect, useState } from "react";
import {
  App,
  Badge,
  Button,
  Card,
  Empty,
  List,
  Pagination,
  Popconfirm,
  Space,
  Switch,
  Tag,
  Tooltip,
  Typography,
} from "antd";
import {
  AimOutlined,
  CheckOutlined,
  DeleteOutlined,
  FileDoneOutlined,
  InfoCircleOutlined,
  ReloadOutlined,
  RightOutlined,
  SendOutlined,
} from "@ant-design/icons";
import { useNavigate } from "react-router-dom";
import { notificationApi } from "../../api/notification";
import {
  NOTIFICATION_TYPE_META,
  type NotificationItem,
  type NotificationList,
  type NotificationPreferences,
  type NotificationPreferencesUpdate,
  type NotificationType,
} from "../../api/notification";

const { Text, Title } = Typography;

const PAGE_SIZE = 10;

/** 通知类型 → 图标（P60 消息列表：类型图标） */
const TYPE_ICONS: Record<NotificationType, React.ReactNode> = {
  SYSTEM: <InfoCircleOutlined />,
  AUDIT: <FileDoneOutlined />,
  MATCH: <AimOutlined />,
  APPLICATION: <SendOutlined />,
};

/** 类型图标底色 */
const TYPE_ICON_COLORS: Record<NotificationType, string> = {
  SYSTEM: "#64748b",
  AUDIT: "#2563eb",
  MATCH: "#059669",
  APPLICATION: "#d97706",
};

/** 筛选 Tab（P60：全部/未读/匹配/审核/投递） */
const FILTER_TABS: Array<{
  key: "ALL" | "UNREAD" | NotificationType;
  label: string;
}> = [
  { key: "ALL", label: "全部" },
  { key: "UNREAD", label: "未读" },
  { key: "MATCH", label: "匹配" },
  { key: "AUDIT", label: "审核" },
  { key: "APPLICATION", label: "投递" },
];

function formatDateTime(value: string): string {
  return value.slice(0, 19).replace("T", " ");
}

/** 渠道开关行（P60 通知偏好设置区：站内/邮件/短信开关） */
const CHANNEL_ROWS: Array<{
  key: "notifyInApp" | "notifyEmail" | "notifySms";
  title: string;
  description: string;
}> = [
  {
    key: "notifyInApp",
    title: "站内消息",
    description: "匹配、审核、投递等关键事件的站内通知（P60 消息列表）",
  },
  {
    key: "notifyEmail",
    title: "邮件提醒",
    description: "关键事件同步发送邮件提醒（需已绑定邮箱）",
  },
  {
    key: "notifySms",
    title: "短信提醒",
    description: "关键事件同步发送短信提醒（需已绑定手机号）",
  },
];

/**
 * P60 通知中心（F9-01 站内消息中心 + F9-04 通知偏好设置，原型 #page-notifications）：
 * - 筛选 Tab：全部/未读/匹配/审核/投递；消息列表：类型图标、标题、内容摘要、时间、已读状态；
 * - 点击未读消息自动标记已读；携带站内跳转链接的消息可跳转对应页面；
 * - 操作：全部已读 / 删除单条（仅接收方本人可见自己的消息）；
 * - 通知偏好设置区（F9-04）：站内/邮件/短信接收开关 + 营销类订阅（需单独明示授权），
 *   保存即时生效，与 F9-02/03 的邮件/短信分发判断同源。
 */
export function NotificationCenterPage() {
  const navigate = useNavigate();
  const { message, modal } = App.useApp();

  const [tab, setTab] = useState<"ALL" | "UNREAD" | NotificationType>("ALL");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<NotificationList>({
    total: 0,
    page: 1,
    pageSize: PAGE_SIZE,
    unreadCount: 0,
    items: [],
  });
  const [loading, setLoading] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // ---- 通知偏好（F9-04）----
  const [prefs, setPrefs] = useState<NotificationPreferences | null>(null);
  const [prefsLoading, setPrefsLoading] = useState(true);
  const [savingPrefs, setSavingPrefs] = useState(false);

  const loadPreferences = useCallback(async () => {
    setPrefsLoading(true);
    try {
      const { data } = await notificationApi.getPreferences();
      setPrefs(data);
    } catch {
      // 错误提示由 axios 拦截器统一弹出
    } finally {
      setPrefsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPreferences();
  }, [loadPreferences]);

  /** 保存偏好（开关切换即保存，保存即时生效） */
  const savePreferences = async (patch: NotificationPreferencesUpdate) => {
    setSavingPrefs(true);
    try {
      const { data } = await notificationApi.updatePreferences(patch);
      setPrefs(data);
      void message.success("通知偏好已保存");
    } catch {
      // 错误提示由 axios 拦截器统一弹出
    } finally {
      setSavingPrefs(false);
    }
  };

  /** 营销类订阅需单独明示授权：开启前二次确认，撤回直接生效 */
  const toggleMarketingOptIn = (checked: boolean) => {
    if (!checked) {
      void savePreferences({ marketingOptIn: false });
      return;
    }
    modal.confirm({
      title: "同意接收营销类消息？",
      content:
        "营销类消息（如平台活动、精选岗位推荐）与关键事件通知分开授权；你可以随时在此撤回订阅。",
      okText: "同意并开启",
      cancelText: "暂不",
      onOk: () => savePreferences({ marketingOptIn: true }),
    });
  };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params: Record<string, string | number | boolean> = { page, pageSize: PAGE_SIZE };
      if (tab === "UNREAD") params.read = false;
      else if (tab !== "ALL") params.type = tab;
      const { data: res } = await notificationApi.list(params);
      setData(res);
    } catch {
      // 错误提示由 axios 拦截器统一弹出
    } finally {
      setLoading(false);
    }
  }, [page, tab]);

  useEffect(() => {
    void load();
  }, [load]);

  /** 点击消息：未读则标记已读；有跳转链接则前往对应页面 */
  const openItem = async (item: NotificationItem) => {
    if (!item.isRead) {
      try {
        await notificationApi.markRead(item.id);
        setData((prev) => ({
          ...prev,
          unreadCount: Math.max(0, prev.unreadCount - 1),
          items: prev.items.map((i) =>
            i.id === item.id
              ? { ...i, isRead: true, readAt: new Date().toISOString() }
              : i,
          ),
        }));
      } catch {
        // 错误提示由 axios 拦截器统一弹出
      }
    }
    if (item.link) navigate(item.link);
  };

  const markAllRead = async () => {
    setMarkingAll(true);
    try {
      const { data: res } = await notificationApi.markAllRead();
      void message.success(res.updated > 0 ? `已标记 ${res.updated} 条通知为已读` : "没有未读通知");
      await load();
    } catch {
      // 错误提示由 axios 拦截器统一弹出
    } finally {
      setMarkingAll(false);
    }
  };

  const remove = async (id: string) => {
    setDeletingId(id);
    try {
      await notificationApi.remove(id);
      void message.success("通知已删除");
      await load();
    } catch {
      // 错误提示由 axios 拦截器统一弹出
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div>
      <div style={{ marginBottom: 16 }}>
        <Title level={4} style={{ marginBottom: 4 }}>
          通知中心
        </Title>
        <Text type="secondary">
          匹配、审核、投递等关键事件的站内消息；未读消息以圆点标识，点击自动标记已读
        </Text>
      </div>

      <Card>
        <Space style={{ marginBottom: 16, width: "100%", justifyContent: "space-between" }} wrap>
          <Space size={12} wrap>
            {FILTER_TABS.map(({ key, label }) => {
              const showBadge = key === "UNREAD" && data.unreadCount > 0;
              return (
                <Button
                  key={key}
                  size="small"
                  type={tab === key ? "primary" : "default"}
                  onClick={() => {
                    setTab(key);
                    setPage(1);
                  }}
                >
                  {showBadge ? <Badge count={data.unreadCount} size="small" offset={[6, 0]}>{label}</Badge> : label}
                </Button>
              );
            })}
          </Space>
          <Space>
            <Button icon={<CheckOutlined />} loading={markingAll} onClick={() => void markAllRead()}>
              全部已读
            </Button>
            <Button icon={<ReloadOutlined />} onClick={() => void load()}>
              刷新
            </Button>
          </Space>
        </Space>

        <List
          loading={loading}
          dataSource={data.items}
          locale={{ emptyText: <Empty description="暂无消息" /> }}
          renderItem={(item) => (
            <List.Item
              style={{
                cursor: "pointer",
                borderRadius: 8,
                paddingInline: 12,
                ...(item.isRead
                  ? {}
                  : { background: "rgba(3, 105, 161, 0.04)", fontWeight: 600 }),
              }}
              onClick={() => void openItem(item)}
              actions={[
                <Popconfirm
                  key="delete"
                  title="确定删除这条通知？"
                  okText="删除"
                  cancelText="取消"
                  onConfirm={(e) => {
                    e?.stopPropagation();
                    void remove(item.id);
                  }}
                  onCancel={(e) => e?.stopPropagation()}
                >
                  <Button
                    size="small"
                    type="text"
                    danger
                    icon={<DeleteOutlined />}
                    loading={deletingId === item.id}
                    onClick={(e) => e.stopPropagation()}
                  />
                </Popconfirm>,
              ]}
            >
              <List.Item.Meta
                avatar={
                  <Badge dot={!item.isRead} offset={[-4, 4]}>
                    <div
                      style={{
                        width: 36,
                        height: 36,
                        borderRadius: 8,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        color: TYPE_ICON_COLORS[item.type],
                        background: "rgba(3, 105, 161, 0.08)",
                        fontSize: 16,
                      }}
                    >
                      {TYPE_ICONS[item.type]}
                    </div>
                  </Badge>
                }
                title={
                  <Space size={8} wrap>
                    <Tag
                      color={NOTIFICATION_TYPE_META[item.type].color}
                      style={{ marginInlineEnd: 0 }}
                    >
                      {NOTIFICATION_TYPE_META[item.type].label}
                    </Tag>
                    <span style={item.isRead ? { fontWeight: 400 } : { fontWeight: 600 }}>
                      {item.title}
                    </span>
                    {!item.isRead && (
                      <Tag color="red" style={{ marginInlineEnd: 0 }}>
                        未读
                      </Tag>
                    )}
                  </Space>
                }
                description={
                  <div>
                    <Text type={item.isRead ? "secondary" : undefined} style={{ fontSize: 13 }}>
                      {item.content.length > 120 ? `${item.content.slice(0, 120)}…` : item.content}
                    </Text>
                    <div style={{ marginTop: 4 }}>
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        {formatDateTime(item.createdAt)}
                      </Text>
                      {item.link && (
                        <Tooltip title="查看详情">
                          <Button
                            type="link"
                            size="small"
                            style={{ paddingInline: 4 }}
                            onClick={(e) => {
                              e.stopPropagation();
                              void openItem(item);
                            }}
                          >
                            查看详情 <RightOutlined style={{ fontSize: 10 }} />
                          </Button>
                        </Tooltip>
                      )}
                    </div>
                  </div>
                }
              />
            </List.Item>
          )}
        />
        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 16 }}>
          <Pagination
            current={data.page}
            pageSize={data.pageSize}
            total={data.total}
            showSizeChanger={false}
            showTotal={(t) => `共 ${t} 条`}
            onChange={(p) => setPage(p)}
          />
        </div>
      </Card>

      {/* F9-04 通知偏好设置区：渠道开关切换即保存，保存即时生效 */}
      <Card title="通知偏好设置" style={{ marginTop: 24 }} loading={prefsLoading}>
        <Space direction="vertical" size={4} style={{ width: "100%", marginBottom: 8 }}>
          <Text type="secondary">
            设置站内消息、邮件、短信的接收偏好；保存后即时生效，影响后续关键事件的分发渠道
          </Text>
        </Space>
        {CHANNEL_ROWS.map(({ key, title, description }) => {
          const channelHint =
            (key === "notifyEmail" && prefs && !prefs.emailBound && "未绑定邮箱，邮件无法送达") ||
            (key === "notifySms" && prefs && !prefs.phoneBound && "未绑定手机号，短信无法送达");
          return (
            <div
              key={key}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 16,
                paddingBlock: 12,
                borderTop: "1px solid rgba(5, 5, 5, 0.06)",
                flexWrap: "wrap",
              }}
            >
              <div>
                <div style={{ fontWeight: 600 }}>{title}</div>
                <Text type="secondary" style={{ fontSize: 13 }}>
                  {description}
                  {channelHint && (
                    <Tag color="warning" style={{ marginInlineStart: 8, marginInlineEnd: 0 }}>
                      {channelHint}
                    </Tag>
                  )}
                </Text>
              </div>
              <Switch
                checked={prefs?.[key] ?? false}
                loading={savingPrefs}
                onChange={(checked) => void savePreferences({ [key]: checked })}
              />
            </div>
          );
        })}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 16,
            paddingBlock: 12,
            borderTop: "1px solid rgba(5, 5, 5, 0.06)",
            flexWrap: "wrap",
          }}
        >
          <div>
            <div style={{ fontWeight: 600 }}>
              营销类消息订阅
              {prefs?.marketingOptIn && (
                <Tag color="green" style={{ marginInlineStart: 8, marginInlineEnd: 0 }}>
                  已授权
                </Tag>
              )}
            </div>
            <Text type="secondary" style={{ fontSize: 13 }}>
              平台活动、精选岗位推荐等营销类消息，与关键事件通知分开授权，可随时撤回
              {prefs?.marketingOptInAt &&
                `（授权时间 ${formatDateTime(prefs.marketingOptInAt)}）`}
            </Text>
          </div>
          <Switch
            checked={prefs?.marketingOptIn ?? false}
            loading={savingPrefs}
            onChange={(checked) => toggleMarketingOptIn(checked)}
          />
        </div>
      </Card>
    </div>
  );
}
