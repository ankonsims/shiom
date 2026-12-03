-- Add originalTitle and url columns to Activity table
-- originalTitle: 原始标题（用于历史匹配）
-- url: 匹配到的 URL（用于跳转）

ALTER TABLE Activity ADD COLUMN originalTitle TEXT;
ALTER TABLE Activity ADD COLUMN url TEXT;
