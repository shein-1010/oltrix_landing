-- ============================================================================
-- Oltrix Education LMS - 03: seed the first course, "Advanced Excel" (Rs. 99)
-- Idempotent: safe to re-run. Chapters and lessons can be edited/removed from
-- the admin dashboard afterwards.
-- ============================================================================

insert into public.courses (
  id, slug, title, short_description, description, thumbnail_url,
  price_paise, currency, duration_label, level, is_published, sort_order
)
values (
  'a0000000-0000-4000-8000-000000000001',
  'advanced-excel',
  'Advanced Excel',
  'Master formulas, formatting, conditional logic and data analysis in Microsoft Excel - then practise with downloadable datasets and notes.',
  E'Advanced Excel is a practical, hands-on course that takes you from the Excel basics to the formulas and formatting skills used every day in real jobs.\n\nYou will learn how the Excel interface works, how to enter and format data cleanly, and how to build formulas with SUM, AVERAGE, COUNT and the IF function. Every lesson comes with notes and practice files you can download and keep.\n\nPay once (Rs. 99) and learn at your own pace, on any device. Your progress is saved automatically, so you can pick up exactly where you left off.',
  null,
  9900, 'INR', '3 hours', 'Beginner', true, 1
)
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Chapters
-- ---------------------------------------------------------------------------
insert into public.chapters (id, course_id, title, description, position, is_published)
values
  ('a1000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001',
   'Chapter 1: Introduction to Excel',
   'Get comfortable with the Excel window, the grid and moving around a workbook.', 1, true),
  ('a1000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001',
   'Chapter 2: Data Entry and Formatting',
   'Enter data cleanly and make it readable with cell, number and conditional formatting.', 2, true),
  ('a1000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001',
   'Chapter 3: Excel Formulas',
   'Write formulas with confidence: SUM, AVERAGE, COUNT and the IF function.', 3, true)
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Lessons
-- ---------------------------------------------------------------------------
insert into public.lessons (id, course_id, chapter_id, title, description, position, is_published, duration_seconds)
values
  -- Chapter 1
  ('b1000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001',
   'Introduction to Excel', 'What Excel is, what it is used for, and how to open a new workbook. Meet the spreadsheet grid and understand what a workbook, a worksheet and a cell are.', 1, true, 0),
  ('b1000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001',
   'Excel Interface', 'A guided tour of the Excel window: the ribbon and tabs, the Quick Access Toolbar, the Name Box, the formula bar, the worksheet grid, sheet tabs and the status bar.', 2, true, 0),
  ('b1000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001',
   'Rows, Columns and Cells', 'Understand rows, columns, cell addresses such as B4, ranges such as A1:C10, and how to select, insert and delete rows and columns safely.', 3, true, 0),
  ('b1000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001',
   'Basic Navigation', 'Move quickly through a worksheet with the keyboard, freeze panes, split windows and jump to specific cells using the Name Box and Ctrl + arrow keys.', 4, true, 0),
  -- Chapter 2
  ('b1000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000002',
   'Data Entry', 'Enter text, numbers and dates correctly, use Fill Handle and Flash Fill, and follow simple rules that keep a dataset clean and analysis-ready.', 1, true, 0),
  ('b1000000-0000-4000-8000-000000000006', 'a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000002',
   'Cell Formatting', 'Format cells like a professional: fonts, borders, fill colours, alignment, Wrap Text, Merge & Center, row heights, column widths and Format Painter.', 2, true, 0),
  ('b1000000-0000-4000-8000-000000000007', 'a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000002',
   'Number Formatting', 'Display numbers the way they should be read: currency, accounting, percentages, dates, comma style, decimals and custom number formats.', 3, true, 0),
  ('b1000000-0000-4000-8000-000000000008', 'a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000002',
   'Conditional Formatting', 'Highlight important values automatically with rules, data bars, colour scales and icon sets - including formulas based on your own conditions.', 4, true, 0),
  -- Chapter 3
  ('b1000000-0000-4000-8000-000000000009', 'a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000003',
   'Basic Formulas', 'How formulas work: the equals sign, operators, cell references, relative vs absolute references, copying formulas and fixing common errors.', 1, true, 0),
  ('b1000000-0000-4000-8000-000000000010', 'a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000003',
   'SUM', 'Add ranges quickly with SUM, use AutoSum, add non-adjacent ranges and combine SUM with conditions to total the right rows.', 2, true, 0),
  ('b1000000-0000-4000-8000-000000000011', 'a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000003',
   'AVERAGE', 'Calculate averages with AVERAGE, understand how it treats blank cells and text, and use AVERAGEIF / AVERAGEIFS for grouped averages.', 3, true, 0),
  ('b1000000-0000-4000-8000-000000000012', 'a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000003',
   'COUNT', 'Count numbers with COUNT, non-empty cells with COUNTA, blank cells with COUNTBLANK and conditions with COUNTIF / COUNTIFS.', 4, true, 0),
  ('b1000000-0000-4000-8000-000000000013', 'a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000003',
   'IF Function', 'Make Excel decide for you: build IF formulas for pass/fail, yes/no and category logic, and nest IF with AND / OR for more conditions.', 5, true, 0)
on conflict (id) do nothing;
