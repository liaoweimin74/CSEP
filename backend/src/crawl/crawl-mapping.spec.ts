import {
  computeConfidence,
  getByPath,
  mapRecord,
  normalizeEducation,
  normalizeEmploymentType,
  normalizeSkillTags,
  parseSalaryRange,
  type CrawlRuleTemplate,
} from './crawl-mapping';

describe('crawl-mapping（F5-06 结构化解析 · 规则模板与清洗）', () => {
  describe('getByPath', () => {
    it('按点路径与数组下标取值', () => {
      const obj = { data: { list: [{ name: '岗位A' }, { name: '岗位B' }] } };
      expect(getByPath(obj, 'data.list')).toEqual([{ name: '岗位A' }, { name: '岗位B' }]);
      expect(getByPath(obj, 'data.list[0].name')).toBe('岗位A');
      expect(getByPath(obj, 'data.missing')).toBeUndefined();
    });
  });

  describe('parseSalaryRange（薪资清洗：统一折算元/月）', () => {
    it.each([
      ['15000-25000', [15000, 25000]],
      ['15k-25k', [15000, 25000]],
      ['15K~25K', [15000, 25000]],
      ['1.5万-2.5万', [15000, 25000]],
      ['8000元以上', [8000, 8000]],
      ['面议', [null, null]],
      ['', [null, null]],
      [null, [null, null]],
      ['15000-25000·14薪', [15000, 25000]],
    ])('%s → %j', (input, expected) => {
      expect(parseSalaryRange(input)).toEqual(expected);
    });
  });

  describe('normalizeEducation / normalizeEmploymentType', () => {
    it.each([
      ['本科及以上', 'BACHELOR'],
      ['大专', 'ASSOCIATE'],
      ['硕士研究生', 'MASTER'],
      ['博士', 'DOCTORATE'],
      ['学历不限', 'ANY'],
      [null, 'ANY'],
    ])('学历 %s → %s', (input, expected) => {
      expect(normalizeEducation(input)).toBe(expected);
    });

    it.each([
      ['实习', 'INTERNSHIP'],
      ['兼职', 'PART_TIME'],
      ['全职', 'FULL_TIME'],
      [null, 'FULL_TIME'],
    ])('工作性质 %s → %s', (input, expected) => {
      expect(normalizeEmploymentType(input)).toBe(expected);
    });
  });

  describe('normalizeSkillTags', () => {
    it('按常见分隔符拆分并去重', () => {
      expect(normalizeSkillTags('Java、Spring Boot，MySQL;Redis')).toEqual([
        'Java',
        'Spring Boot',
        'MySQL',
        'Redis',
      ]);
    });

    it('数组输入清洗后去重，上限 20 个', () => {
      expect(normalizeSkillTags(['Java', 'Java', ''])).toEqual(['Java']);
    });
  });

  describe('computeConfidence（置信度：核心字段为主，辅助字段补充）', () => {
    const full = {
      title: 'x',
      companyName: 'y',
      location: 'z',
      salaryMin: 1,
      salaryMax: 2,
      description: 'd',
      city: 'c',
      skillTags: ['Java'],
    };
    it('全部字段命中为 1', () => {
      expect(computeConfidence(full)).toBe(1);
    });
    it('缺薪资为 0.85；仅岗位名+企业为 0.5；全缺为 0', () => {
      expect(computeConfidence({ ...full, salaryMin: null, salaryMax: null })).toBe(0.85);
      expect(
        computeConfidence({
          title: 'x',
          companyName: 'y',
          location: null,
          salaryMin: null,
          salaryMax: null,
          description: null,
          city: null,
          skillTags: [],
        }),
      ).toBe(0.5);
      expect(
        computeConfidence({
          title: null,
          companyName: null,
          location: null,
          salaryMin: null,
          salaryMax: null,
          description: null,
          city: null,
          skillTags: [],
        }),
      ).toBe(0);
    });
  });

  describe('mapRecord', () => {
    const jsonRule: CrawlRuleTemplate = {
      type: 'JSON',
      listPath: 'data.list',
      externalIdPath: 'id',
      urlPrefix: 'https://jobs.example.gov.cn/',
      fields: {
        title: 'positionName',
        companyName: 'corpName',
        salaryText: 'salary',
        location: 'workPlace',
        city: 'city',
        educationText: 'education',
        skillsText: 'skills',
        description: 'duty',
        externalId: 'id',
        urlPath: 'detailUrl',
      },
    };

    it('JSON 记录按字段映射并清洗（含薪资/学历/标签/链接拼接）', () => {
      const record = mapRecord(
        {
          id: 'JOB-1',
          positionName: 'Java 开发工程师',
          corpName: '某某科技公司',
          salary: '15k-25k',
          workPlace: '北京市海淀区中关村',
          city: '北京',
          education: '本科及以上',
          skills: 'Java、Spring',
          duty: '负责后端开发',
          detailUrl: '/detail/JOB-1',
        },
        jsonRule,
        'https://jobs.example.gov.cn/api/list',
      );

      expect(record.title).toBe('Java 开发工程师');
      expect(record.companyName).toBe('某某科技公司');
      expect(record.salaryMin).toBe(15000);
      expect(record.salaryMax).toBe(25000);
      expect(record.location).toBe('北京市海淀区中关村');
      expect(record.city).toBe('北京');
      expect(record.educationRequirement).toBe('BACHELOR');
      expect(record.skillTags).toEqual(['Java', 'Spring']);
      expect(record.description).toBe('负责后端开发');
      expect(record.externalId).toBe('JOB-1');
      expect(record.sourceUrl).toBe('https://jobs.example.gov.cn/detail/JOB-1');
      // 核心字段 + 职责/城市/技能全部命中 → 置信度满分
      expect(record.confidence).toBe(1);
    });

    it('REGEX 单页公告整页映射', () => {
      const regexRule: CrawlRuleTemplate = {
        type: 'REGEX',
        fields: {
          title: '<h1>([^<]+)</h1>',
          companyName: '单位：([^<]+)<',
          salaryText: '月薪(\\d+)元',
          location: '地点：([^<]+)<',
        },
      };
      const page = '<h1>招聘公告</h1><p>单位：某某研究院<</p><p>月薪8000元</p><p>地点：上海市<</p>';
      const record = mapRecord(page, regexRule, 'https://news.example.edu.cn/notice/1');

      expect(record.title).toBe('招聘公告');
      expect(record.companyName).toBe('某某研究院');
      expect(record.salaryMin).toBe(8000);
      expect(record.location).toBe('上海市');
      // 核心字段齐备但缺职责/城市/技能 → 0.8（仍高于默认阈值 0.7）
      expect(record.confidence).toBe(0.8);
    });

    it('字段缺失时置信度下降且字段为 null（低置信度转人工核对的依据）', () => {
      const record = mapRecord(
        { positionName: '前端开发', corpName: '某公司' },
        jsonRule,
        'https://jobs.example.gov.cn/api/list',
      );
      expect(record.title).toBe('前端开发');
      expect(record.location).toBeNull();
      // 仅命中岗位名(0.3)+企业(0.2) → 0.5 < 0.7，将转人工核对
      expect(record.confidence).toBe(0.5);
    });
  });
});
