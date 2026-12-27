/**
 * F13 课程中心前端接口单元测试（mock axios 客户端，无真实网络）：
 * - 学生端分类列表 fetchStudentCategories 走学生接口 GET /courses/categories
 *   （P18 分类权限修复：学生不再误用管理端接口）；
 * - 管理端 fetchCourseCategories 保持走 GET /admin/courses/categories/list 不变。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./client", () => ({
  api: { get: vi.fn().mockResolvedValue({ data: { items: [] } }) },
}));

import { api } from "./client";
import { fetchCourseCategories, fetchStudentCategories } from "./course";

const mockedGet = vi.mocked(api.get);

beforeEach(() => {
  mockedGet.mockClear();
  mockedGet.mockResolvedValue({ data: { items: [] } });
});

describe("fetchStudentCategories", () => {
  it("请求学生端分类接口 GET /courses/categories", async () => {
    await fetchStudentCategories();
    expect(mockedGet).toHaveBeenCalledTimes(1);
    expect(mockedGet).toHaveBeenCalledWith("/courses/categories");
  });

  it("返回分类列表数据", async () => {
    const categories = {
      items: [{ id: "cat-1", name: "求职技能", description: null, enabled: true, courseCount: 3 }],
    };
    mockedGet.mockResolvedValueOnce({ data: categories });
    await expect(fetchStudentCategories()).resolves.toEqual(categories);
  });
});

describe("fetchCourseCategories（管理端，保持不变）", () => {
  it("仍请求管理端分类接口 GET /admin/courses/categories/list", async () => {
    await fetchCourseCategories();
    expect(mockedGet).toHaveBeenCalledTimes(1);
    expect(mockedGet).toHaveBeenCalledWith("/admin/courses/categories/list");
  });
});
