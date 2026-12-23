import 'package:flutter/material.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import '../services/api.dart';
import 'admin.dart';
import 'finance.dart';
import 'home.dart';
import 'work.dart';

class Shell extends StatefulWidget {
  const Shell({super.key});
  @override
  State<Shell> createState() => _ShellState();
}

class _ShellState extends State<Shell> {
  int index = 0;

  @override
  Widget build(BuildContext context) => Scaffold(
        body: const [HomeScreen(), FinanceScreen(), InboxScreen(), AccountScreen()][index],
        bottomNavigationBar: NavigationBar(
          selectedIndex: index,
          onDestinationSelected: (i) => setState(() => index = i),
          destinations: const [
            NavigationDestination(icon: Icon(LucideIcons.house), label: 'خانه'),
            NavigationDestination(icon: Icon(LucideIcons.wallet), label: 'مالی'),
            NavigationDestination(icon: Icon(LucideIcons.messageSquare), label: 'پیام‌رسان'),
            NavigationDestination(icon: Icon(LucideIcons.user), label: 'حساب من'),
          ],
        ),
      );
}

class InboxScreen extends StatelessWidget {
  const InboxScreen({super.key});
  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('صندوق پیام'), actions: [
          TextButton(
            onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const FormScreen('پیام در تابلو', '/v1/board', [Field('body', 'متن پیام')]))),
            child: const Text('تابلو'),
          ),
          TextButton(
            onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const FormScreen('پیام به مدیران', '/v1/messages/managers', [
                  Field('body', 'متن پیام'),
                  Field('show_on_board', 'نمایش در تابلو؟', options: {'1': 'بله', '': 'خیر'}),
                ]))),
            child: const Text('به مدیران'),
          ),
          TextButton(
            onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const WorkScreen())),
            child: const Text('درخواست‌ها'),
          ),
        ]),
        body: FutureBuilder(
          future: Api.get('/v1/messages'),
          builder: (context, snap) {
            if (snap.hasError) return Center(child: Text('${snap.error}'));
            if (!snap.hasData) return const Center(child: CircularProgressIndicator());
            return ListView(children: [
              for (final m in snap.data!['messages'] as List)
                ListTile(
                  title: Text('${m['body']}'),
                  // Opening a warning records its seen time.
                  onTap: m['kind'] == 'warning' ? () => Api.post('/v1/messages/seen', {'id': m['id']}) : null,
                ),
            ]);
          },
        ),
      );
}

class AccountScreen extends StatefulWidget {
  const AccountScreen({super.key});
  @override
  State<AccountScreen> createState() => _AccountState();
}

class _AccountState extends State<AccountScreen> {
  final password = TextEditingController();

  Future<void> change() async {
    var text = 'رمز تغییر کرد؛ دوباره وارد شوید';
    try {
      await Api.post('/v1/auth/password', {'password': password.text});
    } catch (e) {
      text = '$e';
    }
    if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(text)));
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('حساب من')),
        body: ListView(padding: const EdgeInsets.all(16), children: [
          TextField(controller: password, obscureText: true, decoration: const InputDecoration(labelText: 'رمز جدید')),
          const SizedBox(height: 12),
          FilledButton(onPressed: change, child: const Text('تغییر رمز')),
          const SizedBox(height: 24),
          OutlinedButton(
            onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const FormScreen('ویرایش مشخصات (نیازمند تأیید مدیر)', '/v1/profile/changes', [
                  Field('first_name', 'نام'),
                  Field('last_name', 'نام خانوادگی'),
                  Field('gender', 'جنسیت', options: {'m': 'آقا', 'f': 'خانم'}),
                  Field('phone', 'شماره موبایل', number: true),
                  Field('reason', 'علت (برای تغییر موبایل الزامی)'),
                ]))),
            child: const Text('ویرایش مشخصات'),
          ),
        ]),
      );
}
