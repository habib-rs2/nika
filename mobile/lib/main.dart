import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'screens/shell.dart';
import 'services/api.dart';

final themeMode = ValueNotifier(ThemeMode.light);

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final prefs = await SharedPreferences.getInstance();
  Api.token = prefs.getString('token');
  themeMode.value = prefs.getBool('dark') == true ? ThemeMode.dark : ThemeMode.light;
  runApp(const App());
}

class App extends StatelessWidget {
  const App({super.key});

  ThemeData theme(Brightness b) => ThemeData(
      useMaterial3: true, brightness: b, colorSchemeSeed: const Color(0xFF0F766E), fontFamily: 'IranYekan');

  @override
  Widget build(BuildContext context) => ValueListenableBuilder(
        valueListenable: themeMode,
        builder: (_, mode, __) => MaterialApp(
          debugShowCheckedModeBanner: false,
          theme: theme(Brightness.light),
          darkTheme: theme(Brightness.dark),
          themeMode: mode,
          locale: const Locale('fa', 'IR'), // makes the whole app RTL
          supportedLocales: const [Locale('fa', 'IR')],
          localizationsDelegates: GlobalMaterialLocalizations.delegates,
          home: Api.token == null ? const LoginScreen() : const Shell(),
        ),
      );
}

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key});
  @override
  State<LoginScreen> createState() => _LoginState();
}

class _LoginState extends State<LoginScreen> {
  final phone = TextEditingController(), password = TextEditingController();
  bool busy = false;

  Future<void> login() async {
    setState(() => busy = true);
    try {
      final res = await Api.post('/v1/auth/login', {'phone': phone.text, 'password': password.text});
      Api.token = res['token'] as String;
      (await SharedPreferences.getInstance()).setString('token', Api.token!);
      if (!mounted) return;
      Navigator.pushReplacement(context, MaterialPageRoute(builder: (_) => const Shell()));
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
      setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        body: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(24),
            child: Column(children: [
              Text('مدیریت ساختمان', style: Theme.of(context).textTheme.headlineSmall),
              const SizedBox(height: 24),
              TextField(controller: phone, keyboardType: TextInputType.phone, decoration: const InputDecoration(labelText: 'شماره موبایل')),
              TextField(controller: password, obscureText: true, decoration: const InputDecoration(labelText: 'رمز عبور')),
              const SizedBox(height: 24),
              FilledButton(onPressed: busy ? null : login, child: Text(busy ? 'در حال ورود…' : 'ورود')),
            ]),
          ),
        ),
      );
}
