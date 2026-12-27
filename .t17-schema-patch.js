const fs = require('fs');
const p = 'backend/prisma/schema.prisma';
let s = fs.readFileSync(p, 'utf8');

const enumBlock = `
/// 培养阶段/年级（F1-01/F2-01 v1.1）：本科大一~大四 / 硕士研一~研三 / 博士
enum TrainingStage {
  BACHELOR_1
  BACHELOR_2
  BACHELOR_3
  BACHELOR_4
  MASTER_1
  MASTER_2
  MASTER_3
  DOCTORATE

  @@map("training_stage")
}
`;

const enumAnchor = '@@map("privacy_level")\n}';
if (!s.includes(enumAnchor)) throw new Error('enum anchor not found');
s = s.replace(enumAnchor, enumAnchor + '\n' + enumBlock.trimEnd());

const fieldAnchor = 'privacyLevel         PrivacyLevel                 @default(ADMIN_ONLY) @map("privacy_level")\n';
if (!s.includes(fieldAnchor)) throw new Error('field anchor not found');
const fields = [
  '  /// 培养阶段/年级（v1.1）：用于分年级指导与毕业学年自动开启匹配',
  '  gradeStage           TrainingStage                @default(BACHELOR_1) @map("grade_stage")',
  '  /// 匹配开关（F2-08 v1.1）：低年级默认关闭不参与匹配；进入毕业学年自动开启，可手动提前开启',
  '  matchEnabled         Boolean                      @default(false) @map("match_enabled")',
  '  /// 开关开启时间（毕业学年自动开启或手动提前开启）',
  '  matchEnabledAt       DateTime?                    @map("match_enabled_at") @db.Timestamptz(3)',
  '  /// 是否为系统在毕业学年自动开启（展示口径与重复开启去重）',
  '  matchAutoEnabled     Boolean                      @default(false) @map("match_auto_enabled")',
  '',
].join('\n');
s = s.replace(fieldAnchor, fieldAnchor + fields);

const indexAnchor = '  @@index([privacyLevel, graduationYear])\n';
if (!s.includes(indexAnchor)) throw new Error('index anchor not found');
s = s.replace(indexAnchor, indexAnchor + '  @@index([matchEnabled])\n');

fs.writeFileSync(p, s);
console.log('schema patched');
