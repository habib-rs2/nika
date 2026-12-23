import 'package:flutter/material.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import '../services/api.dart';

const permissionNames = {
  'charge.current': 'تعریف شارژ جاری', 'charge.owner': 'تعریف شارژ مالکانه', 'payment.approve': 'تأیید پرداخت', 'payment.reject': 'رد پرداخت',
  'payment.cancel': 'لغو تأیید پرداخت', 'payment.pending': 'مشاهده پرداخت‌های در انتظار', 'expense.create': 'ثبت هزینه',
  'expense.finance': 'تأیید هزینه (مدیر مالی)', 'expense.final': 'تأیید نهایی هزینه', 'report.finance': 'گزارشات مالی', 'report.export': 'خروجی گزارشات',
  'letter.issue': 'صدور نامه', 'ticket.manage': 'مدیریت درخواست‌ها', 'announcement.create': 'ایجاد اطلاعیه', 'calendar.manage': 'مدیریت تقویم',
  'user.create': 'تعریف کاربر', 'user.initial_password': 'تعیین رمز اولیه', 'user.reset_password': 'بازنشانی رمز', 'role.create': 'تعریف نقش',
  'role.grant': 'اعطای دسترسی', 'role.revoke': 'گرفتن دسترسی', 'user.link_unit': 'ارتباط کاربر با واحد', 'user.approve_changes': 'تأیید تغییرات کاربران',
  'backup.create': 'پشتیبان‌گیری', 'sync.run': 'همگام‌سازی', 'update.announce': 'اعلام به‌روزرسانی', 'settings.manage': 'تنظیمات',
  'board.delete': 'حذف پیام تابلو', 'archive.view': 'مشاهده بایگانی', 'report.info': 'گزارشات اطلاعاتی',
};

class RolesScreen extends StatefulWidget {
  const RolesScreen({super.key});
  @override
  State<RolesScreen> createState() => _RolesState();
}

class _RolesState extends State<RolesScreen> {
  late Future<Map<String, dynamic>> data = Api.get('/v1/roles');

  /// Checklist dialog; returns the chosen keys, or null when dismissed.
  Future<List<String>?> choose(String title, Map<String, String> options, Set<String> selected, [TextEditingController? name]) =>
      showDialog<List<String>>(
        context: context,
        builder: (context) => StatefulBuilder(
          builder: (context, setState) => AlertDialog(
            title: Text(title),
            content: SizedBox(
              width: 320,
              child: ListView(shrinkWrap: true, children: [
                if (name != null) TextField(controller: name, decoration: const InputDecoration(labelText: 'نام نقش')),
                for (final o in options.entries)
                  CheckboxListTile(
                    title: Text(o.value),
                    value: selected.contains(o.key),
                    onChanged: (v) => setState(() => v! ? selected.add(o.key) : selected.remove(o.key)),
                  ),
              ]),
            ),
            actions: [TextButton(onPressed: () => Navigator.pop(context, selected.toList()), child: const Text('ذخیره'))],
          ),
        ),
      );

  Future<void> save(String path, Map body) async {
    try {
      await Api.post(path, body);
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
    }
    if (mounted) setState(() => data = Api.get('/v1/roles'));
  }

  Future<void> editRole([Map? role]) async {
    final name = TextEditingController(text: role?['name']);
    final codes = await choose('نقش', permissionNames, {...?(role?['permissions'] as List?)?.cast<String>()}, name);
    if (codes != null && name.text.trim().isNotEmpty) {
      await save('/v1/roles', {if (role != null) 'id': role['id'], 'name': name.text.trim(), 'permissions': codes});
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('نقش‌ها و دسترسی‌ها')),
        floatingActionButton: FloatingActionButton(onPressed: editRole, child: const Icon(LucideIcons.plus)),
        body: FutureBuilder(
          future: data,
          builder: (context, snap) {
            if (snap.hasError) return Center(child: Text('${snap.error}'));
            if (!snap.hasData) return const Center(child: CircularProgressIndicator());
            final roles = snap.data!['roles'] as List;
            final roleNames = {for (final r in roles) '${r['id']}': '${r['name']}'};
            return ListView(children: [
              for (final r in roles)
                ListTile(leading: const Icon(LucideIcons.shield), title: Text('${r['name']}'), onTap: () => editRole(r)),
              const Divider(),
              const ListTile(title: Text('نقش کاربران')),
              for (final u in snap.data!['users'] as List)
                ListTile(
                  title: Text('${u['name']}'),
                  subtitle: Text([for (final id in u['role_ids'] as List) roleNames[id]].nonNulls.join('، ')),
                  onTap: () async {
                    final ids = await choose('${u['name']}', roleNames, {...(u['role_ids'] as List).cast<String>()});
                    if (ids != null) await save('/v1/users/roles', {'user_id': u['id'], 'role_ids': ids});
                  },
                ),
            ]);
          },
        ),
      );
}
