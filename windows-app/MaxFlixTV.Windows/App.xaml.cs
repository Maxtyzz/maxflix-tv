using System.Threading;
using System.Windows;

namespace MaxFlixTV.Windows;

public partial class App : Application
{
    private Mutex? _single;

    protected override void OnStartup(StartupEventArgs e)
    {
        // Uma instancia so: dois players abertos brigam pela mesma conta.
        _single = new Mutex(true, "MaxFlixTV.Windows.Single", out var first);
        if (!first)
        {
            MessageBox.Show("O MaxFlix TV ja esta aberto.",
                "MaxFlix TV", MessageBoxButton.OK, MessageBoxImage.Information);
            Shutdown();
            return;
        }
        base.OnStartup(e);
    }
}
