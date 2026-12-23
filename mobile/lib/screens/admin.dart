import 'package:flutter/material.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:shamsi_date/shamsi_date.dart';
import '../services/api.dart';
import '../widgets/date_picker.dart';
import 'finance.dart';
import 'home.dart';
import 'roles.dart';
import 'work.dart';

void _toast(BuildContext c, String t) => ScaffoldMessenger.of(c).showSnackBar(SnackBar(content: Text(t)));
void _open(BuildContext c, Widget w) => Navigator.push(c, MaterialPageRoute(builder: (_) => w));

class AdminScreen extends StatelessWidget {
  const AdminScreen({super.key});

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('پنل مدیریتی')),
        body: FutureBuilder(
          future: Api.get('/v1/admin'),
          builder: (context, snap) {
            if (snap.hasError) return Center(child: Text('${snap.error}'));
            if (!snap.hasData) return const Center(child: CircularProgressIndicator());
            final can = (snap.data!['permissions'] as List).toSet();
            final users = {for (final u in snap.data!['users'] as List) '${u['id']}': '${u['name']} (${u['phone']})'};
            Widget tile(IconData icon, String title, Widget page) =>
                ListTile(leading: Icon(icon), title: Text(title), onTap: () => _open(context, page));
            return ListView(children: [
              tile(LucideIcons.wrench, 'درخواست‌ها', const WorkScreen()),
              if (can.contains('announcement.create'))
                tile(LucideIcons.megaphone, 'ایجاد اطلاعیه', const FormScreen('ایجاد اطلاعیه', '/v1/announcements', [
                  Field('title', 'عنوان'),
                  Field('body', 'متن'),
                  Field('audience', 'مخاطب', options: {'all': 'همه', 'tenants': 'ساکنین', 'owners': 'مالکین'}),
                ])),
              if (can.contains('calendar.manage'))
                tile(LucideIcons.calendarPlus, 'افزودن رویداد', const FormScreen('رویداد', '/v1/calendar', [
                  Field('title', 'عنوان'),
                  Field('date', 'تاریخ', date: true),
                  Field('description', 'توضیح'),
                ])),
              if (can.contains('letter.issue'))
                tile(LucideIcons.fileText, 'صدور نامه', const FormScreen('صدور نامه', '/v1/letters', [
                  Field('title', 'عنوان'),
                  Field('body', 'متن نامه'),
                ])),
              if (['expense.create', 'expense.finance', 'expense.final', 'report.finance'].any(can.contains))
                tile(LucideIcons.banknote, 'هزینه‌ها', const WorkScreen(expenses: true)),
              if (can.contains('payment.pending')) tile(LucideIcons.circleCheck, 'تأیید پرداخت‌ها', const PendingScreen()),
              if (can.contains('user.create'))
                tile(LucideIcons.userPlus, 'تعریف کاربر', const FormScreen('تعریف کاربر', '/v1/users', [
                  Field('first_name', 'نام'),
                  Field('last_name', 'نام خانوادگی'),
                  Field('gender', 'جنسیت', options: {'m': 'آقا', 'f': 'خانم'}),
                  Field('phone', 'شماره موبایل', number: true),
                  Field('unit_number', 'شماره واحد (رمز اولیه)', number: true),
                ])),
              if (can.contains('user.link_unit'))
                tile(LucideIcons.building2, 'تعریف واحد', FormScreen('تعریف واحد', '/v1/units', [
                  const Field('number', 'شماره واحد', number: true),
                  Field('owner_id', 'مالک', options: users),
                  Field('tenant_id', 'ساکن', options: users),
                  const Field('floor', 'طبقه', number: true, numeric: true),
                  const Field('area', 'متراژ', number: true, numeric: true),
                  const Field('residents', 'تعداد نفرات', number: true, numeric: true),
                  const Field('ownership_start', 'شروع مالکیت', date: true),
                  const Field('contract_start', 'شروع قرارداد', date: true),
                  const Field('contract_end', 'پایان قرارداد', date: true),
                ])),
              if (snap.data!['is_super'] == 1) tile(LucideIcons.shield, 'نقش‌ها و دسترسی‌ها', const RolesScreen()),
              if (snap.data!['is_super'] == 1)
                tile(LucideIcons.receipt, 'تعریف شارژ', const FormScreen('تعریف شارژ', '/v1/charges', [
                  Field('fund', 'صندوق', options: fundNames),
                  Field('method', 'روش محاسبه (مالکانه فقط ثابت)', options: {'fixed': 'ثابت', 'residents': 'نفرات', 'area': 'متراژ'}),
                  Field('title', 'عنوان'),
                  Field('amount', 'مبلغ (ریال)', number: true, numeric: true),
                  Field('apply_date', 'تاریخ اعمال', date: true),
                  Field('due_date', 'سررسید', date: true),
                ])),
            ]);
          },
        ),
      );
}

class Field {
  final String key, label;
  final bool number, numeric, date; // number: keypad; numeric: sent as a number
  final Map<String, String>? options;
  const Field(this.key, this.label, {this.number = false, this.numeric = false, this.date = false, this.options});
}

class FormScreen extends StatefulWidget {
  final String title, path;
  final List<Field> fields;
  const FormScreen(this.title, this.path, this.fields, {super.key});
  @override
  State<FormScreen> createState() => _FormState();
}

class _FormState extends State<FormScreen> {
  final values = <String, String>{};
  bool busy = false;
  final requestId = '${DateTime.now().microsecondsSinceEpoch}-${identityHashCode(Object())}';

  Future<void> submit() async {
    setState(() => busy = true);
    try {
      await Api.post(widget.path, {
        'id': requestId,
        for (final f in widget.fields)
          if ((values[f.key] ?? '').isNotEmpty)
            f.key: f.numeric ? num.tryParse(latin(values[f.key]!).replaceAll(',', '')) : values[f.key],
      });
      if (!mounted) return;
      _toast(context, 'ثبت شد');
      Navigator.pop(context);
    } catch (e) {
      if (!mounted) return;
      _toast(context, '$e');
      setState(() => busy = false);
    }
  }

  Widget input(Field f) {
    if (f.options != null) {
      return DropdownButton<String>(
        isExpanded: true,
        hint: Text(f.label),
        value: values[f.key],
        items: [for (final o in f.options!.entries) DropdownMenuItem(value: o.key, child: Text(o.value))],
        onChanged: (v) => setState(() => values[f.key] = v!),
      );
    }
    if (f.date) {
      return TextButton(
        onPressed: () async {
          final d = await pickJalali(context, Jalali.now());
          if (d != null) setState(() => values[f.key] = d.toDateTime().toIso8601String().substring(0, 10));
        },
        child: Text('${f.label}: ${values[f.key] == null ? 'انتخاب' : jalali(values[f.key]!)}'),
      );
    }
    return TextField(
      keyboardType: f.number ? TextInputType.number : TextInputType.text,
      decoration: InputDecoration(labelText: f.label),
      onChanged: (v) => values[f.key] = v,
    );
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(widget.title)),
        body: ListView(padding: const EdgeInsets.all(16), children: [
          for (final f in widget.fields) input(f),
          const SizedBox(height: 16),
          FilledButton(onPressed: busy ? null : submit, child: const Text('ثبت')),
        ]),
      );
}

class PendingScreen extends StatefulWidget {
  const PendingScreen({super.key});
  @override
  State<PendingScreen> createState() => _PendingState();
}

class _PendingState extends State<PendingScreen> {
  late Future<Map<String, dynamic>> data = Api.get('/v1/admin');

  Future<void> act(String id, String action, [String? reason]) async {
    try {
      await Api.post('/v1/payments/$id/$action', {if (reason != null) 'reason': reason});
    } catch (e) {
      if (mounted) _toast(context, '$e');
    }
    if (mounted) setState(() => data = Api.get('/v1/admin'));
  }

  Future<void> reject(String id) async {
    var reason = '';
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: const Text('دلیل رد'),
        content: TextField(onChanged: (v) => reason = v),
        actions: [TextButton(onPressed: () => Navigator.pop(c, true), child: const Text('رد پرداخت'))],
      ),
    );
    if (ok == true && reason.trim().isNotEmpty) await act(id, 'reject', reason.trim());
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('در انتظار تأیید')),
        body: FutureBuilder(
          future: data,
          builder: (context, snap) {
            if (snap.hasError) return Center(child: Text('${snap.error}'));
            if (!snap.hasData) return const Center(child: CircularProgressIndicator());
            return ListView(children: [
              for (final p in snap.data!['pending'] as List)
                Card(child: Column(children: [
                  ListTile(
                    title: Text('واحد ${p['unit']} · ${money(p['amount'])} ریال · ${fundNames[p['fund']]}'),
                    subtitle: Text('کد پیگیری ${p['tracking_code']} · ${jalali(p['paid_date'])}'),
                  ),
                  OverflowBar(children: [
                    TextButton(onPressed: () => act(p['id'], 'approve'), child: const Text('تأیید')),
                    TextButton(onPressed: () => reject(p['id']), child: const Text('رد')),
                  ]),
                ])),
            ]);
          },
        ),
      );
}
