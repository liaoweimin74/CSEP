import { ApplicationNotificationService } from './application-notification.service';

describe('ApplicationNotificationService（投递状态通知入口 → F9-02/03 分发）', () => {
  function makeService() {
    const dispatch = { dispatch: jest.fn().mockResolvedValue(undefined) };
    return { service: new ApplicationNotificationService(dispatch as never), dispatch };
  }

  it('转发为 type=APPLICATION 的关键事件分发（站内/邮件/短信按偏好）', async () => {
    const { service, dispatch } = makeService();
    await service.notify({
      userId: '11111111-1111-4111-8111-111111111111',
      title: '投递状态更新',
      content: '你投递的岗位进入「面试邀约」',
      link: '/student/applications',
      metadata: { applicationId: 'app-1', event: 'INTERVIEW_INVITED' },
    });

    expect(dispatch.dispatch).toHaveBeenCalledWith({
      userId: '11111111-1111-4111-8111-111111111111',
      type: 'APPLICATION',
      title: '投递状态更新',
      content: '你投递的岗位进入「面试邀约」',
      link: '/student/applications',
      metadata: { applicationId: 'app-1', event: 'INTERVIEW_INVITED' },
    });
  });

  it('未传 link/metadata 时不透传该字段', async () => {
    const { service, dispatch } = makeService();
    await service.notify({ userId: 'u-1', title: '标题', content: '内容' });

    expect(dispatch.dispatch).toHaveBeenCalledWith({
      userId: 'u-1',
      type: 'APPLICATION',
      title: '标题',
      content: '内容',
    });
  });
});
